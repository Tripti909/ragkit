# Azure demo API

This deployment keeps the existing SQLite database, Chroma collection, and uploaded PDFs
on a separate Azure managed data disk. It runs one API container and a Caddy HTTPS reverse
proxy on a small Ubuntu VM. The API container is not published directly; Caddy is the only
public path to it. Keep the frontend on Render Static Site and set its API URL to the Azure
HTTPS hostname.

This is a small, single-VM team demo, not a highly available production architecture. SQLite
and Chroma are intentionally kept to one API instance. Your Microsoft credits may cover
eligible resource charges, but availability, expiration, and eligible services depend on the
subscription. Check the Azure pricing calculator and Cost Management before creating
resources; a budget alert is a notification, not a spending cap.

## 1. Check the subscription and budget

1. In Azure Portal, open **Subscriptions** and confirm the subscription that holds the
   Microsoft credits is selected and active.
2. Check the credit expiration date and eligible services.
3. Use the Azure Pricing Calculator for a small Linux VM, its OS disk, a separate managed
   data disk, and a static public IP in the chosen region.
4. Create a Cost Management budget alert below the credit balance. Do not assume Azure will
   automatically stop resources when the credits are exhausted.

## 2. Create the VM and network

1. Create an Ubuntu 24.04 LTS virtual machine in a region eligible for the subscription.
   Choose a size with at least 2 vCPUs and 4 GiB RAM for the backend and ChromaDB.
2. Create a static Standard public IP and assign a unique DNS name label. The resulting
   Azure hostname will be used for HTTPS.
3. Create a new managed data disk and attach it to the VM. Configure its delete option as
   **Detach**, not **Delete**, so deleting/replacing the VM does not delete the data disk.
4. In the network security group, allow inbound TCP 80 and 443. Allow SSH (TCP 22) only from
   your current public IP; do not allow SSH from `Any`.
5. Do not open port 8000. The API container only exposes that port to the private Docker
   network; Caddy handles public HTTPS.

## 3. Format and mount the new data disk

SSH into the VM and identify the new, empty disk:

```bash
lsblk -f
```

Only for a **new empty disk** (formatting destroys existing contents), create an ext4
filesystem. On many Azure SCSI VMs the first data disk is `/dev/disk/azure/scsi1/lun0`;
confirm the device from `lsblk` before running `mkfs`:

```bash
sudo mkfs.ext4 /dev/disk/azure/scsi1/lun0
sudo mkdir -p /mnt/ragkit-data
sudo blkid /dev/disk/azure/scsi1/lun0
```

Copy the UUID from `blkid` and add it to `/etc/fstab` so the disk mounts after VM restarts:

```text
UUID=PASTE-DISK-UUID-HERE /mnt/ragkit-data ext4 defaults,nofail 0 2
```

Then mount it and grant the container's non-root UID access:

```bash
sudo mount -a
sudo chown 10001:10001 /mnt/ragkit-data
findmnt /mnt/ragkit-data
```

Before any redeployment, verify the disk remains attached and mounted at this path.

## 4. Install Docker and deploy the API

Install Docker Engine and the Docker Compose plugin using the official Ubuntu instructions:
<https://docs.docker.com/engine/install/ubuntu/>.

Clone the repository onto the VM. For a private repository, use a read-only deploy key; do
not put a GitHub token in the clone URL.

```bash
git clone https://github.com/Tripti909/ragkit.git
cd ragkit/deployment/azure
cp .env.example .env
chmod 600 .env
```

Edit `deployment/azure/.env` on the VM and set:

- `API_DOMAIN` to the full Azure public-IP DNS hostname.
- `CORS_ORIGINS` to a JSON array containing only the deployed Render frontend origin,
  such as `["https://ragkit-demo.onrender.com"]`.
- `GEMINI_API_KEY` to the existing Gemini key.
- `RAGKIT_DEMO_PASSWORD` to a private, randomly generated team passphrase of at least
  16 characters.
- `RAGKIT_DEMO_TOKEN_SECRET` to a different random secret of at least 32 characters.

Keep this `.env` file only on the VM, with mode `600`; never commit it or share either
secret in chat. Then build and start the services:

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 api caddy
```

Caddy obtains and renews the HTTPS certificate when the public DNS hostname resolves to
the VM and ports 80/443 are reachable.

## 5. Configure the Render frontend

In the Render Static Site settings, set the build environment variable
`VITE_API_BASE_URL` to `https://YOUR-AZURE-API-HOSTNAME` and trigger a new deploy. The
frontend asks for the team passphrase; the backend returns a short-lived bearer token. The
token remains in memory only and is not included in the JavaScript bundle or browser storage.

The backend's public `/health` endpoint reports service status. Every `/api/*` endpoint
except `/api/auth/token` requires a valid bearer token. The API rejects requests when demo
auth secrets are missing, so configure both before connecting the frontend.

## 6. Verify access, shared project, and persistence

1. Open the Render site, enter the team passphrase, and confirm the server-side
   **RagKit Shared Demo** project appears. Project listing and CRUD are connected to the API.
2. The current frontend's upload and chat screens are still sample UI. Use the authenticated
   PowerShell upload/chat examples in the repository's root `README.md` to test those API
   endpoints directly. Uploads without an explicit `projectId` belong to the shared demo
   project.
3. Ask a clearly unrelated question and confirm the API falls back when retrieved evidence
   is insufficient.
4. Restart the API container:

   ```bash
   docker compose restart api
   ```

   Confirm the same document remains listed and can still be retrieved.
5. Rebuild/redeploy the API, then repeat the document and retrieval checks. The independent
   managed disk should retain `/mnt/ragkit-data`.
6. Check `docker compose logs api caddy` for failures. Never log or paste `.env` values.

For frontend/API CORS troubleshooting, verify `CORS_ORIGINS` exactly matches the deployed
frontend origin, including `https://` and excluding a trailing slash. CORS is not an
authentication control; the bearer-token check protects API routes independently.

## Rollback and cleanup

Keep the managed data disk attached and mounted when updating the application. To stop
charges when the demo is not in use, stop/deallocate the VM; verify the data disk is retained.
Deleting the VM may leave the disk and public IP billable, so review each resource separately
in Azure Portal. Do not delete the data disk unless its contents are no longer needed.
