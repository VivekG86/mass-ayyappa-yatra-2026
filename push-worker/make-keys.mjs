// Run once:  node push-worker/make-keys.mjs
// Makes the VAPID key pair that signs the notifications, plus a random coordinator key.
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jwk = privateKey.export({ format: 'jwk' });
const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
const admin = randomBytes(12).toString('base64url');

console.log(`
1) Public key — put it in assets/config.js (PUSH_CONFIG.publicKey) AND push-worker/wrangler.toml (VAPID_PUBLIC):

${pub}

2) Private key — keep secret. Save it into the worker with:
   npx wrangler secret put VAPID_PRIVATE_JWK
   and paste this line when asked:

${JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d })}

3) Coordinator key — keep secret, give it only to coordinators. Save it with:
   npx wrangler secret put ADMIN_KEY
   and paste:

${admin}
`);
