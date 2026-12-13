// Usage: npm run hash-password -- 'your-password'
import bcrypt from "bcryptjs";

const pw = process.argv[2];
if (!pw) {
  console.error("Usage: npm run hash-password -- '<password>'");
  process.exit(1);
}
const hash = await bcrypt.hash(pw, 12);
console.log(hash);
console.log("\nBase64 (paste this into ADMIN_PASSWORD_HASH if your host mangles '$'):");
console.log("base64:" + Buffer.from(hash).toString("base64"));
