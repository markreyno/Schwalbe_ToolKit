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

Run the Toolkit website and inventory services on the desktop. On the phone, open **Inventory Management** and sign in with your employee email and password. Choose a list opened by an administrator. Enter the team name and both counters, then choose the area and enter the location barcode. New barcodes are registered when you submit. For bulk racks, enter a pallet ID.

Use **Take a reference photo** to check a label while entering the SKU and quantity in pieces. The photo stays on your device. The app does not yet recognize labels or count bundles. Check the fields and tap **Save count** while online. Sign out before sharing the phone.

## Picker Water (optional)

Push notifications for installed PWA require HTTPS and a trusted cert on the phone.

## Ports

| Port | Protocol | Purpose |
|------|----------|---------|
| 48730 | HTTP | CA trust bootstrap only |
| 48731 | HTTPS | Freight Pictures |
| 48732 | HTTPS | PalletVision |
| 48734 | HTTPS | Connect hub + `/install` |
