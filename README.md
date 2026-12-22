# Actualización webs

A small, self-hosted website change monitor. Add public web pages, check them on demand, and review a readable history of their content changes.

## Requirements

- Node.js 20 or later

## Run locally

```sh
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Set `PORT` to use another port. Monitored pages and snapshots are saved to `data/monitor.json`; set `DATA_FILE` to change its location.

## Use

Enter an HTTP(S) page URL and choose **Add website**. Select a page to see its check history, or use **Check now** to fetch it again. The first successful check establishes a baseline; later checks show added and removed text.

Checks follow public HTTP(S) redirects only. Local, private, reserved, and otherwise non-public IP addresses are rejected after DNS resolution, and requests are pinned to the validated address. Pages are limited to 1 MiB per check and checks time out after 15 seconds.

## Verify

```sh
npm test
```
