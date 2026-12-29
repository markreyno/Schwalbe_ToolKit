# Connect PWA (phone hub)

The Connect PWA is a phone hub on port **48734** (HTTPS only) with links to Freight Pictures, PalletVision and Inventory Management.

## Desktop and website setup

Open **Connect PWA** in the desktop app or the website. The website reads the same live hub status from the desktop app, so keep the toolkit open.

1. Open **Connect PWA** in the toolkit.
2. Choose **Local network** or **Tailscale**.
3. When HTTPS is ready, scan the QR or copy the link (opens **`/install`**).
4. If HTTPS is not ready, fix certificates and use **Retry certificate** — the hub does not fall back to HTTP.

**Local network:** scan the CA trust QR first (`http://<desktop>:48730/`) if the phone has not trusted the desktop CA.

## Install flow

- **`/install`** — Add to Home Screen steps; Android install prompt when available.
- **`/`** — Warehouse tools hub (no install banners).
- Service worker and manifest require **HTTPS** and a trusted certificate on the phone.

If Android shows “already installed” but **Open app** does nothing after an uninstall, the install page offers steps to clear the stale install (Settings → Apps, Chrome site data).

## Inventory Management

Run the inventory service on the desktop. Open **Inventory Management** from the HTTPS phone hub. Anyone who can reach the hub on your private network can count on open lists without a login. Each browser profile gets a phone identity for scan history and edits. Use the hub only on a trusted network. Choose an open list and a warehouse area. Scan a bay, then scan products. Scan another bay to switch. For damaged labels, type in the same field and press Enter. Use **Reference photo** to preview a label locally. Photos are not uploaded or automatically counted.

Open **History** under a part to see individual scans by bay. Edit your own scans by entering the number of boxes or singles. The original pack size determines the total pieces. When the visible counted and expected quantities match, use **Lock SKU** to protect that match from AP+ updates. You can unlock your own matches while the list is open. Sign out before sharing the phone.

## Picker Water (optional)

Push notifications for installed PWA require HTTPS and a trusted cert on the phone.

## Ports

| Port | Protocol | Purpose |
|------|----------|---------|
| 48730 | HTTP | CA trust bootstrap only |
| 48731 | HTTPS | Freight Pictures |
| 48732 | HTTPS | PalletVision |
| 48734 | HTTPS | Connect hub + `/install` |
