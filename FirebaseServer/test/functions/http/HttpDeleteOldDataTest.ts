/**
 * Copyright 2026 Chris Cartland. All Rights Reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Unit tests for the extracted httpDeleteOldData handler core. H5 of
 * the handler testing plan + audit follow-up (auth chain).
 *
 * deleteOldData is sinon-stubbed — controller-layer concern. The
 * handler's job is the auth chain + config gate + query-param parsing.
 */

import { expect } from 'chai';
import * as sinon from 'sinon';

import { handleDeleteOldData } from '../../../src/functions/http/DeleteData';
import {
  setImpl as setServerConfigDBImpl,
  resetImpl as resetServerConfigDBImpl,
} from '../../../src/database/ServerConfigDatabase';
import {
  setImpl as setAuthServiceImpl,
  resetImpl as resetAuthServiceImpl,
} from '../../../src/controller/AuthService';
import { FakeServerConfigDatabase } from '../../fakes/FakeServerConfigDatabase';
import { FakeAuthService } from '../../fakes/FakeAuthService';
import * as DatabaseCleaner from '../../../src/controller/DatabaseCleaner';

const ALLOWED_EMAIL = 'allowed@example.com';
const DENIED_EMAIL = 'denied@example.com';
const PUSH_KEY = 'test-push-key';
const OK_TOKEN = 'google-id-token-xyz';

describe('handleDeleteOldData (pure handler core)', () => {
  let fakeConfig: FakeServerConfigDatabase;
  let fakeAuth: FakeAuthService;
  let deleteStub: sinon.SinonStub;

  beforeEach(() => {
    fakeConfig = new FakeServerConfigDatabase();
    fakeAuth = new FakeAuthService();
    setServerConfigDBImpl(fakeConfig);
    setAuthServiceImpl(fakeAuth);
    deleteStub = sinon.stub(DatabaseCleaner, 'deleteOldData').resolves({ deleted: 7 });
    fakeConfig.seed({
      body: {
        deleteOldDataEnabled: true,
        remoteButtonPushKey: PUSH_KEY,
        remoteButtonAuthorizedEmails: [ALLOWED_EMAIL],
      },
    });
    fakeAuth.seedDecoded({ email: ALLOWED_EMAIL, email_verified: true });
  });

  afterEach(() => {
    resetServerConfigDBImpl();
    resetAuthServiceImpl();
    sinon.restore();
  });

  it('returns 400 Disabled when deleteOldDataEnabled is false', async () => {
    fakeConfig.clear();
    fakeConfig.seed({
      body: {
        deleteOldDataEnabled: false,
        remoteButtonPushKey: PUSH_KEY,
        remoteButtonAuthorizedEmails: [ALLOWED_EMAIL],
      },
    });

    const result = await handleDeleteOldData({
      query: {},
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 400,
      body: { error: 'Disabled' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('returns 401 Unauthorized when push key header is missing', async () => {
    const result = await handleDeleteOldData({
      query: {},
      pushKeyHeader: undefined,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 401,
      body: { error: 'Unauthorized (key).' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('returns 403 Forbidden when push key does not match', async () => {
    const result = await handleDeleteOldData({
      query: {},
      pushKeyHeader: 'wrong-key',
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 403,
      body: { error: 'Forbidden (key).' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('returns 401 Unauthorized when id-token header is missing', async () => {
    const result = await handleDeleteOldData({
      query: {},
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: undefined,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 401,
      body: { error: 'Unauthorized (token).' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('returns 403 Forbidden (user) when email is not in allowlist', async () => {
    fakeAuth.seedDecoded({ email: DENIED_EMAIL, email_verified: true });

    const result = await handleDeleteOldData({
      query: {},
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 403,
      body: { error: 'Forbidden (user).' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('returns 403 Forbidden (user) when an allowlisted email is not verified', async () => {
    fakeAuth.seedDecoded({ email: ALLOWED_EMAIL, email_verified: false });

    const result = await handleDeleteOldData({
      query: {},
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 403,
      body: { error: 'Forbidden (user).' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('parses cutoffTimestampSeconds from query and passes it through', async () => {
    await handleDeleteOldData({
      query: { cutoffTimestampSeconds: '1234567890' },
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(deleteStub.calledOnce).to.be.true;
    const [cutoff, dryRun] = deleteStub.firstCall.args;
    expect(cutoff).to.equal(1234567890);
    expect(dryRun).to.equal(false);
  });

  it('sets dryRun=true when the query contains a dryRun key (regardless of value)', async () => {
    // The pre-extraction code uses `'dryRun' in request.query` — key
    // presence is what matters, not its value. Tests pin that.
    await handleDeleteOldData({
      query: { dryRun: '', cutoffTimestampSeconds: '100' },
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(deleteStub.firstCall.args[1]).to.equal(true);
  });

  // M7 validation: the cutoff must be present, finite, positive, and not
  // in the future. Pre-M7, a missing param passed `null` into the
  // Firestore delete queries (opaque 500) and NaN / future values were
  // forwarded unchecked.

  it('returns 400 when the query omits cutoffTimestampSeconds', async () => {
    const result = await handleDeleteOldData({
      query: {},
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 400,
      body: { error: 'Missing cutoffTimestampSeconds' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('returns 400 for a non-numeric cutoff (NaN never reaches the delete)', async () => {
    const result = await handleDeleteOldData({
      query: { cutoffTimestampSeconds: 'not-a-number' },
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 400,
      body: { error: 'Invalid cutoffTimestampSeconds' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('returns 400 for zero and negative cutoffs', async () => {
    for (const bad of ['0', '-5']) {
      const result = await handleDeleteOldData({
        query: { cutoffTimestampSeconds: bad },
        pushKeyHeader: PUSH_KEY,
        googleIdTokenHeader: OK_TOKEN,
      });

      expect(result).to.deep.equal({
        kind: 'error',
        status: 400,
        body: { error: 'Invalid cutoffTimestampSeconds' },
      });
    }
    expect(deleteStub.called).to.be.false;
  });

  it('returns 400 for a future cutoff (a huge value cannot mean delete-everything)', async () => {
    const result = await handleDeleteOldData({
      query: { cutoffTimestampSeconds: '1e99' },
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
      nowSeconds: 2000,
    });

    expect(result).to.deep.equal({
      kind: 'error',
      status: 400,
      body: { error: 'cutoffTimestampSeconds must not be in the future' },
    });
    expect(deleteStub.called).to.be.false;
  });

  it('accepts cutoff == now (deliberate delete-all-history remains expressible)', async () => {
    await handleDeleteOldData({
      query: { cutoffTimestampSeconds: '2000' },
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
      nowSeconds: 2000,
    });

    expect(deleteStub.calledOnce).to.be.true;
    expect(deleteStub.firstCall.args[0]).to.equal(2000);
  });

  it('returns 200 ok with the { dryRun, summary } shape', async () => {
    const result = await handleDeleteOldData({
      query: { dryRun: '1', cutoffTimestampSeconds: '100' },
      pushKeyHeader: PUSH_KEY,
      googleIdTokenHeader: OK_TOKEN,
    });

    expect(result).to.deep.equal({
      kind: 'ok',
      data: { dryRun: true, summary: { deleted: 7 } },
    });
  });
});
