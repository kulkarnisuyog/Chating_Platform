const https = require("node:https");
const fs = require("node:fs");

for (const [i, ca] of ["restricted", "control"].entries()) {
  const read = file => fs.readFileSync("/work/" + ca + "/" + file);
  const names = ["good", "dns", "sub", "ipv4", "ipv6"];
  if (ca === "restricted") names.push("expired", "hostname");
  for (const [j, name] of names.entries()) {
    const server = https.createServer({
      key: read((j >= 5 ? "good" : name) + ".key"),
      cert: Buffer.concat([read(name + ".crt"), read("issuer.crt")]),
    }, (req, res) => {
      const suffix = name === "hostname" && req.headers.host.startsWith("127.") ? "-ip" : "";
      fs.appendFileSync("/work/requests", ca + "-" + name + suffix + "\n");
      res.setHeader("Content-Type", "text/plain");
      res.end(ca + "-" + name);
    });
    server.listen(19440 + i * 10 + j, "::");
  }
}
