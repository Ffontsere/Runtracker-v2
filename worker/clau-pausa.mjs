// Crea (o canvia) la clau que Pausa fa servir per llegir les dades del rellotge.
//   node worker/clau-pausa.mjs
// La clau queda a worker/.pausa-key i com a secret PAUSA_KEY del Worker. No es mostra.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LLETRES = "0123456789abcdefghjkmnpqrstvwxyz"; // sense i, l, o, u: es copia bé a mà
const clau = [...randomBytes(20)].map(b => LLETRES[b & 31]).join(""); // 100 bits
const r = spawnSync("npx --yes wrangler secret put PAUSA_KEY", { cwd: fileURLToPath(new URL(".", import.meta.url)), input: clau, encoding: "utf8", shell: true });
if (r.status !== 0) {
  console.error("No s'ha pogut desar el secret:\n" + (r.stderr || r.stdout || r.error?.message));
  process.exitCode = 1;
} else {
  writeFileSync(new URL("./.pausa-key", import.meta.url), clau.match(/.{4}/g).join("-") + "\n", { mode: 0o600 });
  console.log("Fet. La clau és a worker/.pausa-key.");
}
