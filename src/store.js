import fs from "node:fs";
import path from "node:path";

const dataFile = path.resolve(process.env.DATA_FILE || "data/monitor.json");

export function readSites() {
  try {
    const parsed = JSON.parse(fs.readFileSync(dataFile, "utf8"));
    if (!Array.isArray(parsed.sites)) throw new Error("Stored monitor data is invalid.");
    return parsed.sites;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new Error(`Could not read monitor data: ${error.message}`);
  }
}

export function writeSites(sites) {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  const tempFile = `${dataFile}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tempFile, JSON.stringify({ sites }, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tempFile, dataFile);
  } catch (error) {
    try { fs.rmSync(tempFile, { force: true }); } catch { /* Keep the original persistence error. */ }
    throw new Error(`Could not save monitor data: ${error.message}`);
  }
}
