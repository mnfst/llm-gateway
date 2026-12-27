// Unit tests hash and encrypt with throwaway secrets, so scrypt's deliberate
// cost (about 50 ms a call) buys nothing here. Calls that ask for a specific
// cost keep it; the default one becomes the cheapest allowed.
const crypto = require('crypto');

if (!crypto.scryptSync.isCheap) {
  const scryptSync = crypto.scryptSync;
  crypto.scryptSync = (password, salt, keylen, options) =>
    scryptSync(password, salt, keylen, options ?? { N: 2, r: 1 });
  crypto.scryptSync.isCheap = true;
  crypto.scryptSync.original = scryptSync;
}
