import { describe, expect, it } from 'vitest';
import firebaseConfig from '../../firebase-applet-config.json';
import { PRODUCTION_DOMAIN_URL } from './iamV22.ts';
import {
  buildRecommendedAuthorizedDomains,
  classifyFirebaseGoogleSignInError,
  extractFirebaseAuthErrorCode,
  getFirebaseAuthorizedDomainsUrl,
  getFirebaseSignInProvidersUrl,
  getGoogleCloudCredentialsUrl,
  isDomainAuthorizationErrorCode,
  OFFICIAL_FIREBASE_AUTH_DOMAIN,
  OFFICIAL_FIREBASE_PROJECT_ID,
  OFFICIAL_PRODUCTION_HOSTNAMES,
} from './firebaseAuthErrors.ts';

describe('firebaseAuthErrors — Google Sign-In Production diagnostics', () => {
  it('extracts Firebase auth code from both FirebaseError object and message string', () => {
    expect(
      extractFirebaseAuthErrorCode({
        code: 'auth/unauthorized-domain',
        message: 'Firebase: Error (auth/unauthorized-domain).',
      }),
    ).toBe('auth/unauthorized-domain');

    expect(
      extractFirebaseAuthErrorCode(new Error('Firebase: Error (auth/unauthorized-domain).')),
    ).toBe('auth/unauthorized-domain');

    expect(
      extractFirebaseAuthErrorCode(new Error('Firebase: Error (auth/unauthorized-continue-uri).')),
    ).toBe('auth/unauthorized-continue-uri');
  });

  it('classifies auth/unauthorized-domain on www.k-capital.vn with exact hostname and Admin guidance', () => {
    const result = classifyFirebaseGoogleSignInError(
      new Error('Firebase: Error (auth/unauthorized-domain).'),
      {
        hostname: 'www.k-capital.vn',
        projectId: firebaseConfig.projectId,
        authDomain: firebaseConfig.authDomain,
      },
    );

    expect(result.code).toBe('auth/unauthorized-domain');
    expect(isDomainAuthorizationErrorCode(result.code)).toBe(true);
    expect(result.severity).toBe('error');
    expect(result.hostname).toBe('www.k-capital.vn');
    expect(result.projectId).toBe('norse-gantry-hv85f');
    expect(result.authDomain).toBe('norse-gantry-hv85f.firebaseapp.com');
    expect(result.recommendedDomains).toEqual(['www.k-capital.vn', 'k-capital.vn']);
    expect(result.summary).toContain('www.k-capital.vn');
    expect(result.summary).toContain('norse-gantry-hv85f');
    expect(result.adminGuidance.join(' ')).toContain('Authorized domains');
    expect(result.adminGuidance.join(' ')).toContain('www.k-capital.vn');
    expect(result.adminGuidance.join(' ')).toContain('k-capital.vn');
    expect(result.summary).not.toContain('KNA_Financial-MAP_V2');
  });

  it('classifies auth/unauthorized-continue-uri for employee activation/reset links with Authorized domains guidance', () => {
    const result = classifyFirebaseGoogleSignInError(
      { code: 'auth/unauthorized-continue-uri' },
      {
        hostname: 'www.k-capital.vn',
        projectId: firebaseConfig.projectId,
        authDomain: firebaseConfig.authDomain,
      },
    );

    expect(result.code).toBe('auth/unauthorized-continue-uri');
    expect(isDomainAuthorizationErrorCode(result.code)).toBe(true);
    expect(result.severity).toBe('error');
    expect(result.recommendedDomains).toEqual(['www.k-capital.vn', 'k-capital.vn']);
    expect(result.summary).toContain('Authorized domains');
    expect(result.summary).toContain('norse-gantry-hv85f');
    expect(result.adminGuidance.join(' ')).toContain('Authorized domains');
  });

  it('classifies auth/unauthorized-domain on apex k-capital.vn and preserves both production hostnames', () => {
    const result = classifyFirebaseGoogleSignInError(
      { code: 'auth/unauthorized-domain' },
      {
        hostname: 'https://k-capital.vn/',
        projectId: firebaseConfig.projectId,
        authDomain: firebaseConfig.authDomain,
      },
    );

    expect(result.code).toBe('auth/unauthorized-domain');
    expect(result.hostname).toBe('k-capital.vn');
    expect(result.recommendedDomains).toEqual(['www.k-capital.vn', 'k-capital.vn']);
    expect(result.toastMessage).toContain('k-capital.vn');
    expect(result.toastMessage).toContain('norse-gantry-hv85f');
  });

  it('includes a staging hostname ahead of official production hostnames when blocked there', () => {
    const result = classifyFirebaseGoogleSignInError(
      { code: 'auth/unauthorized-domain' },
      { hostname: 'kna-financial-map.bao-pham88889.workers.dev' },
    );

    expect(result.recommendedDomains).toEqual([
      'kna-financial-map.bao-pham88889.workers.dev',
      'www.k-capital.vn',
      'k-capital.vn',
    ]);
    expect(buildRecommendedAuthorizedDomains('localhost')).toEqual([
      'www.k-capital.vn',
      'k-capital.vn',
    ]);
  });

  it('builds exact Firebase Console and Google Cloud Console URLs for norse-gantry-hv85f', () => {
    expect(getFirebaseAuthorizedDomainsUrl(firebaseConfig.projectId)).toBe(
      'https://console.firebase.google.com/project/norse-gantry-hv85f/authentication/settings',
    );
    expect(getFirebaseSignInProvidersUrl(firebaseConfig.projectId)).toBe(
      'https://console.firebase.google.com/project/norse-gantry-hv85f/authentication/providers',
    );
    expect(getGoogleCloudCredentialsUrl(firebaseConfig.projectId)).toBe(
      'https://console.cloud.google.com/apis/credentials?project=norse-gantry-hv85f',
    );
  });

  it('classifies popup-blocked, popup-closed-by-user, network-request-failed, and unknown errors cleanly', () => {
    const popupBlocked = classifyFirebaseGoogleSignInError(
      { code: 'auth/popup-blocked' },
      { hostname: 'www.k-capital.vn' },
    );
    expect(popupBlocked.code).toBe('auth/popup-blocked');
    expect(isDomainAuthorizationErrorCode(popupBlocked.code)).toBe(false);
    expect(popupBlocked.severity).toBe('error');
    expect(popupBlocked.summary).toContain('www.k-capital.vn');

    const popupClosed = classifyFirebaseGoogleSignInError({ code: 'auth/popup-closed-by-user' });
    expect(popupClosed.code).toBe('auth/popup-closed-by-user');
    expect(popupClosed.severity).toBe('info');

    const networkErr = classifyFirebaseGoogleSignInError({ code: 'auth/network-request-failed' });
    expect(networkErr.code).toBe('auth/network-request-failed');
    expect(networkErr.severity).toBe('error');
    expect(networkErr.summary).toContain('norse-gantry-hv85f.firebaseapp.com');

    const generic = classifyFirebaseGoogleSignInError(new Error('Unexpected OAuth failure'));
    expect(generic.code).toBe('unknown');
    expect(generic.severity).toBe('error');
    expect(generic.summary).toBe('Unexpected OAuth failure');
  });

  it('locks official Production Firebase invariants and keeps PRODUCTION_DOMAIN_URL unchanged', () => {
    expect(firebaseConfig.projectId).toBe(OFFICIAL_FIREBASE_PROJECT_ID);
    expect(firebaseConfig.authDomain).toBe(OFFICIAL_FIREBASE_AUTH_DOMAIN);
    expect(OFFICIAL_PRODUCTION_HOSTNAMES).toEqual(['www.k-capital.vn', 'k-capital.vn']);
    expect(PRODUCTION_DOMAIN_URL).toBe('https://k-capital.vn');
  });
});
