const https = require("node:https");
const fs = require("node:fs");

for (const [i, ca] of ["restricted", "control"].entries()) {
  const read = file => fs.readFileSync("/work/" + ca + "/" + file);
  for (const [j, name] of ["good", "dns", "sub", "ipv4", "ipv6"].entries()) {
    const server = https.createServer({
      key: read(name + ".key"),
      cert: Buffer.concat([read(name + ".crt"), read("issuer.crt")]),
    }, (req, res) => {
      fs.appendFileSync("/work/requests", ca + "-" + name + "\n");
      res.setHeader("Content-Type", "text/plain");
      res.end(ca + "-" + name);
    });
    server.listen(19440 + i * 10 + j, "::");
  }
}
