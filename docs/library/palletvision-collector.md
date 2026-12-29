# PalletVision Data Collector

Collect training examples for inventory counting or pallet dimensions. Only dimension videos go through frame extraction. Inventory samples stay separate from live count lists.

## Ports and security

- Desktop phone server: TCP **48732** (HTTP by default; see [Phone transport](phone-https.md))
- Private-network clients only (RFC1918, link-local, Tailscale)
- Device pairing token required for uploads

## Desktop setup

1. Open the tool and choose a data folder (default under your user folder).
2. Select **Local network** or **Tailscale**.
3. Scan the QR or copy the pairing link to the phone.
4. Review the pallet table; use **Open** for folders and **Edit** for metadata fixes.

## Inventory counting

1. On the desktop or paired phone, choose **Inventory counting**. Take or choose one clear photo showing every package on the pallet. Use JPEG or PNG and keep all photos together under 40 MB.
2. Choose **Boxes** or **Bundles**, then **Single SKU** or **Mixed SKUs**. Use pallets with just one package type. Loose tires stay in the scanner workflow.
3. Enter one row per distinct part number. Record the verified number of packages and pieces per package. For mixed pallets, use **Add SKU** for additional parts.
4. Box labels must face the camera. For bundles, record how many labels are visible in the full photo, including zero. Scan or enter the side barcode for every SKU. A label close-up is optional. These training records do not register barcodes in the live inventory catalog.
5. Check the totals, mark the verification box and save. On the desktop expand the sample in **Collected pallets** to check the breakdown. **Open** shows the photos and metadata.json.

## Dimension videos on the phone

1. Open the pairing link on your phone.
2. Tap **Choose video** and pick an existing clip from your gallery or files (no in-page camera recording).
3. Enter measured dimensions (inches), optional notes/reference ID.
4. Tap **Save & Upload**.

## Offline queue

- The phone client queues captures in **IndexedDB** when offline.
- After reconnecting, choose **Retry** for failed uploads. Keep the page open until the desktop confirms receipt.
- Do not clear site data if you have queued captures.

## Upload lock / busy state

- Only one heavy upload or desktop import runs at a time.
- If the desktop shows upload busy, wait or check the event log for stale lock release.

## Troubleshooting

**Phone cannot connect**

- Same private network or Tailscale; check firewall for port **48732**.
- Confirm “Upload server is running” on the desktop.

**Frame extraction fails**

- FFmpeg is bundled; open the pallet folder and verify `video.webm` exists.
- Check processing status on the desktop.

**Dimensions wrong**

- The tool does **not** auto-measure; workers must enter real measurements.
