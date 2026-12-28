import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export function rustPeer(name: string) {
  const child = spawn("frape-interop", [name], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const exit = new Promise<number | null>(resolve => child.once("exit", resolve));
  return {
    async call(command: string, frame = "") {
      child.stdin.write(command + " " + frame + "\n");
      const line = await lines.next();
      if (line.done) throw new Error("OpenMLS stopped during " + command);
      return line.value;
    },
    async close() {
      child.stdin.end();
      if (await exit !== 0) throw new Error("OpenMLS exited unsuccessfully");
    },
  };
}
