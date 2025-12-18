#!/bin/bash

# Exit immediately if a command exits with a non-zero status.
set -e

# --- Functions ---

# Function to check if a command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# --- Main Script ---

echo "Starting MediaMTX Web UI Setup..."

# 1. Check for Docker and Docker Compose
if ! command_exists docker; then
    echo "Error: Docker is not installed. Please install Docker and try again."
    exit 1
fi

if ! command_exists docker-compose; then
    echo "Error: Docker Compose is not installed. Please install Docker Compose and try again."
    exit 1
fi

echo "Docker and Docker Compose found."

# 2. Create necessary directories
echo "Creating data directories..."
mkdir -p backend/data

# This is a placeholder. Users should create their own media mount points.
# Example: sudo mkdir -p /mnt/usb1
echo "NOTE: Please ensure your removable drives are mounted in directories like /mnt/usb1."
echo "You must edit the 'docker-compose.yml' file to match your actual mount points."


# 3. Build and start the Docker containers
echo "Building and starting the application with Docker Compose..."
echo "This may take a few minutes on the first run..."
docker-compose down
docker-compose up --build -d

echo "----------------------------------------"
echo "Setup Complete!"
echo "The application should now be running."
echo "Access the web interface at: http://localhost:3000"
echo "----------------------------------------"

exit 0
