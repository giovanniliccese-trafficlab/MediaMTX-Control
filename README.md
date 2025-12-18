# MediaMTX FFmpeg Web UI

This is a web application for controlling and managing FFmpeg streaming tasks with a MediaMTX server. It's designed to run in Docker and provides a user-friendly interface for starting, stopping, and scheduling FFmpeg processes that stream video files to MediaMTX.

## Quick Start

1.  **Prerequisites**: Ensure you have `Docker` and `Docker Compose` installed on your Linux server.
2.  **Installation**: Run the installation script:
    ```bash
    chmod +x install.sh
    ./install.sh
    ```
3.  **Access**: Open your web browser and navigate to `http://<your-server-ip>:3000`.

---

## **IMPORTANT: Configuring Video Sources (USB/Network Drives)**

For the application to find your video files, you **must** correctly configure the `docker-compose.yml` file to mount your video directories into the container.

### Step 1: Find the Path to Your Drive

First, you need to find the mount path of your USB drive or network share on your **host Linux system**.

*   **For USB Drives**: After plugging in the drive, run the `lsblk` or `df -h` command to list the connected devices. Look for your drive to find its mount point. It will typically be something like `/mnt/usb1`, `/media/your_username/drive_name`, or `/dev/sda1`.

    ```bash
    # Example using lsblk
    lsblk
    # NAME   MAJ:MIN RM   SIZE RO TYPE MOUNTPOINT
    # sda      8:0    0 465.8G  0 disk
    # └─sda1   8:1    0 465.8G  0 part /mnt/my_videos
    ```
    In this example, the path you need is `/mnt/my_videos`.

*   **For Network Shares**: You should already know the path where you mounted your network share (e.g., `/mnt/nas`).

### Step 2: Edit `docker-compose.yml`

Open the `docker-compose.yml` file in a text editor. Find the `volumes` section for the `app` service.

You need to edit this part:

```yaml
    volumes:
      - ./backend/data:/usr/src/app/data
      # --- IMPORTANT ---
      # Mount your removable drives or network shares here.
      # The left side is the path on your host machine (from Step 1).
      # The right side is the path inside the container. It should always be under /media/.
      # Add one line per drive. Example:
      - /mnt/usb1:/media/usb1:ro
      # - /mnt/network_share:/media/network_share:ro
```

*   **Replace `/mnt/usb1`** with the actual path you found in Step 1.
*   The path on the right side (`/media/usb1`) is how the drive will be seen *inside* the application. You can change `usb1` to a more descriptive name if you like (e.g., `/media/movies`).
*   The `:ro` at the end makes the drive "read-only" inside the container, which is a good safety measure to prevent accidental deletions.

**Example:**

If your USB drive is mounted at `/mnt/my_videos` on your server, your `volumes` section should look like this:

```yaml
    volumes:
      - ./backend/data:/usr/src/app/data
      - /mnt/my_videos:/media/videos:ro
```

### Step 3: Restart the Application

After saving your changes to `docker-compose.yml`, you must restart the application for the new volume configuration to take effect:

```bash
# Stop the current containers
sudo docker compose down

# Start them again with the new settings
sudo docker compose up -d --build
```

Now, when you use the "Browse" feature in the web UI, you should see the contents of your drive inside the specified folder (e.g., inside `/media/videos`).
