import { execFileSync } from 'node:child_process';
if (!(process.env.CONVEX_DEPLOY_KEY || '').startsWith('prod:blissful-hawk-149|')) throw new Error('Production deployment target mismatch');
function get(name) {
  try {
    return execFileSync('pnpm', ['exec', 'convex', 'env', 'get', name, '--prod'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch { throw new Error('Cannot check production SMS configuration with the available deployment permission. No settings were changed.'); }
}
const apiKey = get('MNOTIFY_API_KEY');
const sender = get('MNOTIFY_SENDER_ID');
const otp = get('WEBSITE_OTP_SECRET');
console.log(JSON.stringify({ providerKeyConfigured: Boolean(apiKey), senderConfigured: Boolean(sender), senderLengthValid: sender.length > 0 && sender.length <= 11, otpSecretConfigured: otp.length >= 32, changesMade: false }));
if (!apiKey || !sender || sender.length > 11) throw new Error('Production SMS settings need completion before customer SMS sign-in can be activated.');
