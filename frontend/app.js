document.addEventListener('DOMContentLoaded', () => {

    const API_URL = '/api';

    // --- DOM Elements ---
    const taskDashboard = document.getElementById('task-dashboard');
    const addTaskForm = document.getElementById('addTaskForm');
    const fileList = document.getElementById('fileList');
    const breadcrumb = document.getElementById('breadcrumb');
    const inputFile = document.getElementById('inputFile');
    const addTaskModalEl = document.getElementById('addTaskModal');
    const addTaskModal = new bootstrap.Modal(addTaskModalEl);
    const settingsForm = document.getElementById('settingsForm');
    const themeSelector = document.getElementById('themeSelector');
    const logoUrlInput = document.getElementById('logoUrl');
    const appLogo = document.getElementById('app-logo');
    const logModal = document.getElementById('logModal');
    const refreshLogBtn = document.getElementById('refresh-log-btn');

    let currentBrowsePath = '';
    let cpuChart, ramChart; // Chart instances

    // --- Functions ---

    /**
     * Updates the chart with new data
     */
    function updateCharts(history) {
        if (!cpuChart || !ramChart) return;

        const labels = history.map(p => new Date(p[0]));
        const cpuData = history.map(p => p[1]);
        const ramData = history.map(p => p[2]);

        cpuChart.data.labels = labels;
        cpuChart.data.datasets[0].data = cpuData;
        
        ramChart.data.labels = labels;
        ramChart.data.datasets[0].data = ramData;

        cpuChart.update('none'); // 'none' for no animation
        ramChart.update('none');
    }


    /**
     * Fetches system stats and updates the UI
     */
    async function fetchSystemStats() {
        try {
            const timeWindow = document.getElementById('chartTimeWindow').value || '3600';
            // Fetch MediaMTX status and system stats concurrently
            const [statsResponse, mtxResponse] = await Promise.all([
                fetch(`${API_URL}/system-stats?timeWindow=${timeWindow}`),
                fetch(`${API_URL}/mediamtx-status`)
            ]);

            // Process MediaMTX Status
            if (mtxResponse.ok) {
                const mtx = await mtxResponse.json();
                const mtxStatusEl = document.getElementById('mediamtx-status');
                if (mtx.status === 'online') {
                    mtxStatusEl.innerHTML = '<span class="badge bg-success">Online</span>';
                } else {
                    mtxStatusEl.innerHTML = `<span class="badge bg-danger" title="${mtx.error || ''}">Offline</span>`;
                }
            } else {
                 document.getElementById('mediamtx-status').innerHTML = '<span class="badge bg-danger">Error</span>';
            }

            // Process System Stats
            if (statsResponse.ok) {
                const stats = await statsResponse.json();
                // Update the charts with the historical data
                updateCharts(stats.history);
            } else {
                console.error('Failed to fetch system stats');
            }

        } catch (error) {
            console.error('Error fetching system stats:', error);
        }
    }

    // --- State ---
    let activeHlsPlayers = {}; // To manage HLS instances

    /**
     * Formats the running time from seconds into HH:MM:SS.
     */
    function formatDuration(seconds) {
        const h = Math.floor(seconds / 3600).toString().padStart(2, '0');
        const m = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
        const s = Math.floor(seconds % 60).toString().padStart(2, '0');
        return `${h}:${m}:${s}`;
    }

    /**
     * Renders the dashboard from the currentTasks array.
     */
    function renderDashboard() {
            const taskIdsOnPage = Array.from(taskDashboard.querySelectorAll('.task-card')).map(card => card.dataset.taskId);
            const newTaskIds = currentTasks.map(task => task.id);

            // 1. Remove tasks that are no longer present
            taskIdsOnPage.forEach(id => {
                if (!newTaskIds.includes(id)) {
                    const cardToRemove = taskDashboard.querySelector(`.task-card[data-task-id="${id}"]`);
                    if (cardToRemove) cardToRemove.parentElement.remove();
                }
            });

            // 2. Add or update tasks
            currentTasks.forEach(task => {
                const existingCard = taskDashboard.querySelector(`.task-card[data-task-id="${task.id}"]`);
                if (existingCard) {
                    // Update existing card
                    updateTaskCard(task);
                } else {
                    // Add new card
                    createTaskCard(task);
                }
            });
            
            if(currentTasks.length === 0) {
                 taskDashboard.innerHTML = '<p class="text-muted">No active tasks.</p>';
            }
    }
    
    /**
     * Fetches tasks from the API and triggers a dashboard render.
     */
    async function fetchTasks() {
        try {
            const response = await fetch(`${API_URL}/tasks`);
            if (!response.ok) throw new Error('Failed to fetch tasks');
            currentTasks = await response.json();
            renderDashboard();
        } catch (error) {
             console.error('Error fetching and rendering tasks:', error);
        }
    }

    /**
     * Creates a new task card and adds it to the dashboard.
     */
    function createTaskCard(task) {
        const getStatusBadge = (status) => {
            switch (status) {
                case 'running': return 'bg-success';
                case 'scheduled': return 'bg-info';
                case 'pending': return 'bg-secondary';
                case 'error': return 'bg-danger';
                case 'stopped': return 'bg-warning';
                default: return 'bg-dark';
            }
        };

        const cardContainer = document.createElement('div');
        cardContainer.className = 'col-md-6 col-lg-4 mb-4';
        cardContainer.innerHTML = `
            <div class="card task-card h-100" data-task-id="${task.id}">
                <video id="video-${task.id}" class="video-preview" controls muted autoplay style="display: none;"></video>
                <div class="card-body">
                    <h5 class="card-title">${task.name}</h5>
                    <p class="card-text">
                        <strong>Status:</strong> <span class="badge ${getStatusBadge(task.status)} task-status">${task.status}</span><br>
                        <span class="task-runtime-container" style="display: none;">
                            <strong>Running Time:</strong> <span class="task-runtime">00:00:00</span><br>
                        </span>
                        <strong>Input:</strong> <code>${task.inputFile}</code>
                        ${task.startTime ? `<strong>Scheduled for:</strong> ${new Date(task.startTime).toLocaleString()}` : ''}
                    </p>
                </div>
                <div class="card-footer">
                    <!-- Buttons will be updated dynamically -->
                </div>
            </div>
        `;
        taskDashboard.appendChild(cardContainer);
        updateTaskCard(task); // Populate dynamic content
        initializePlayer(task); // Initialize player for new cards
    }

    /**
     * Updates the content of an existing task card, handling player state.
     */
    function updateTaskCard(task) {
        const card = taskDashboard.querySelector(`.task-card[data-task-id="${task.id}"]`);
        if (!card) return;

        const oldStatus = card.dataset.status;
        card.dataset.status = task.status;

        // Update status badge
        const statusEl = card.querySelector('.task-status');
        const getStatusBadge = (status) => {
             switch (status) {
                case 'running': return 'bg-success';
                case 'scheduled': return 'bg-info';
                case 'pending': return 'bg-secondary';
                case 'error': return 'bg-danger';
                case 'stopped': return 'bg-warning';
                default: return 'bg-dark';
            }
        };
        statusEl.textContent = task.status;
        statusEl.className = `badge ${getStatusBadge(task.status)} task-status`;
        
        // Update running time and video visibility
        const runtimeContainer = card.querySelector('.task-runtime-container');
        const runtimeEl = card.querySelector('.task-runtime');
        const videoEl = card.querySelector('.video-preview');

        if (task.status === 'running' && task.actualStartTime) {
            const now = new Date();
            const start = new Date(task.actualStartTime);
            const seconds = Math.floor((now - start) / 1000);
            runtimeEl.textContent = formatDuration(seconds);
            runtimeContainer.style.display = 'block';
            if(videoEl) videoEl.style.display = 'block';


            // --- State Change Logic: Start player if status changed to running ---
            if (oldStatus !== 'running') {
                console.log(`Status changed to running for ${task.name}. Initializing player in 2 seconds...`);
                // Add a delay to give the stream time to initialize on the server
                setTimeout(() => {
                    initializePlayer(task);
                }, 2000);
            }

        } else {
            runtimeContainer.style.display = 'none';
            if(videoEl) videoEl.style.display = 'none';


            // --- State Change Logic: Destroy player if status changed from running ---
            if (oldStatus === 'running') {
                 console.log(`Status changed from running for ${task.name}. Destroying player.`);
                 destroyPlayer(task.id);
            }
        }

        // Update buttons
        const footer = card.querySelector('.card-footer');
        const buttons = `
            ${task.status !== 'running' ? `
                <button class="btn btn-success btn-sm start-task-btn" data-task-id="${task.id}">
                    <i class="bi bi-play-circle"></i> Start
                </button>
            ` : `
                <button class="btn btn-warning btn-sm stop-task-btn" data-task-id="${task.id}">
                    <i class="bi bi-stop-circle"></i> Stop
                </button>
            `}
            <button class="btn btn-info btn-sm edit-task-btn" data-task-id="${task.id}">
                <i class="bi bi-pencil"></i> Edit
            </button>
            <button class="btn btn-danger btn-sm delete-task-btn" data-task-id="${task.id}">
                <i class="bi bi-trash"></i> Delete
            </button>
        `;
        footer.innerHTML = buttons;
    }

    /**
     * Destroys an HLS player instance and hides the video element.
     */
    function destroyPlayer(taskId) {
        if (activeHlsPlayers[taskId]) {
            console.log(`Destroying player for task ${taskId}`);
            activeHlsPlayers[taskId].destroy();
            delete activeHlsPlayers[taskId];
        }
        const videoElement = document.getElementById(`video-${taskId}`);
        if (videoElement) {
            videoElement.style.display = 'none';
            videoElement.src = '';
        }
    }

    /**
     * Initializes HLS.js player for a task's video preview with retry logic.
     */
    function initializePlayer(task) {
        // If a player already exists for this task, do nothing.
        if (activeHlsPlayers[task.id]) {
            return;
        }

        const videoElement = document.getElementById(`video-${task.id}`);
        const hlsUrl = `http://${window.location.hostname}:8888/${task.name}/index.m3u8`;

        if (!videoElement) return;

        const maxRetries = 5;

        if (Hls.isSupported()) {
            const hls = new Hls({
                manifestLoadingMaxRetry: maxRetries,
                manifestLoadingRetryDelay: 1000,
            });

            // Store the instance
            activeHlsPlayers[task.id] = hls;

            hls.on(Hls.Events.ERROR, function (event, data) {
                if (data.fatal) {
                    console.error(`HLS fatal error for ${task.name}.`, data);
                    // Destroy on fatal error so it can be retried on next refresh
                    destroyPlayer(task.id);
                }
            });

            hls.loadSource(hlsUrl);
            hls.attachMedia(videoElement);
            hls.on(Hls.Events.MANIFEST_PARSED, function () {
                console.log(`Manifest parsed for ${task.name}, playing.`);
                videoElement.play().catch(e => console.error("Autoplay failed for new stream:", e));
            });
        } else if (videoElement.canPlayType('application/vnd.apple.mpegurl')) {
            // Basic retry for native HLS
            let currentRetry = 0;
            videoElement.src = hlsUrl;
            videoElement.addEventListener('loadedmetadata', function () {
                videoElement.play().catch(e => console.error("Autoplay failed for new stream:", e));
            });
            videoElement.addEventListener('error', () => {
                if (currentRetry < maxRetries) {
                    currentRetry++;
                    setTimeout(() => videoElement.load(), 2000);
                }
            });
        }
    }


    /**
     * Handles the submission of the add task form
     */
    const browseButton = document.getElementById('browseButton');
    const fileBrowserModal = new bootstrap.Modal(document.getElementById('fileBrowserModal'));

    const directoryTree = document.getElementById('directory-tree');
    const currentPathInput = document.getElementById('current-path');
    const selectFilesBtn = document.getElementById('select-files-btn');

    /**
     * Creates a nested list structure for the directory tree.
     */
    async function buildDirectoryTree(element, path) {
        const response = await fetch(`${API_URL}/browse?path=${encodeURIComponent(path)}`);
        const items = await response.json();
        const directories = items.filter(item => item.isDirectory);

        if (directories.length === 0) {
            // No subdirectories, remove the expand icon if it exists
            const expandIcon = element.querySelector('.expand-icon');
            if (expandIcon) expandIcon.remove();
            return;
        }

        const ul = document.createElement('ul');
        ul.className = 'list-group ms-3';
        ul.style.display = 'none'; // Initially hidden

        for (const dir of directories) {
            const li = document.createElement('li');
            li.className = 'list-group-item list-group-item-action directory-item';
            li.dataset.path = dir.path;
            li.innerHTML = `
                <i class="bi bi-caret-right-fill expand-icon"></i>
                <i class="bi bi-folder"></i> ${dir.name}
            `;
            ul.appendChild(li);
        }
        element.appendChild(ul);
    }
    
    /**
     * Fetches and displays the files for a given path in the file list view.
     */
    async function displayFiles(path = '') {
        try {
            const response = await fetch(`${API_URL}/browse?path=${encodeURIComponent(path)}`);
            if (!response.ok) throw new Error('Failed to browse files');
            const items = await response.json();
            const files = items.filter(item => !item.isDirectory);

            fileList.innerHTML = '';
            if (files.length === 0) {
                fileList.innerHTML = '<li class="list-group-item text-muted">No files in this directory.</li>';
                return;
            }

            files.forEach(file => {
                const item = `
                    <li class="list-group-item">
                        <input class="form-check-input me-2" type="checkbox" value="${file.path}" id="file-${file.path.replace(/[^a-zA-Z0-9]/g, '')}">
                        <label class="form-check-label" for="file-${file.path.replace(/[^a-zA-Z0-9]/g, '')}">
                            <i class="bi bi-file-earmark-play"></i> ${file.name}
                        </label>
                    </li>`;
                fileList.innerHTML += item;
            });
        } catch (error) {
            console.error('Error displaying files:', error);
            fileList.innerHTML = `<li class="list-group-item text-danger">${error.message}</li>`;
        }
    }


    /**
     * Handles clicks within the directory tree for expansion and selection.
     */
    directoryTree.addEventListener('click', async (e) => {
        const item = e.target.closest('.directory-item');
        if (!item) return;

        const path = item.dataset.path;
        currentPathInput.value = `/media/${path}`;
        
        // Display files for the selected directory
        displayFiles(path);

        // Handle tree expansion
        const sublist = item.querySelector('ul');
        if (sublist) {
            // Toggle visibility of existing sublist
            sublist.style.display = sublist.style.display === 'none' ? 'block' : 'none';
            const icon = item.querySelector('.expand-icon');
            icon.classList.toggle('bi-caret-right-fill');
            icon.classList.toggle('bi-caret-down-fill');
        } else {
             // Fetch and build the sublist
            await buildDirectoryTree(item, path);
            const newSublist = item.querySelector('ul');
             if (newSublist) {
                newSublist.style.display = 'block';
                const icon = item.querySelector('.expand-icon');
                if (icon) {
                    icon.classList.add('bi-caret-down-fill');
                    icon.classList.remove('bi-caret-right-fill');
                }
            }
        }
    });

    /**
     * Handles the "Select Files" button click.
     */
    selectFilesBtn.addEventListener('click', () => {
        const selectedFiles = Array.from(fileList.querySelectorAll('input[type="checkbox"]:checked'))
            .map(checkbox => `/media/${checkbox.value}`);
        
        if (selectedFiles.length > 0) {
            inputFile.value = selectedFiles.join('|');
        }
        
        fileBrowserModal.hide();
        addTaskModal.show();
    });


    // Add event listener to the browse button to initialize the file browser
    browseButton.addEventListener('click', async () => {
        directoryTree.innerHTML = ''; // Clear previous tree
        const response = await fetch(`${API_URL}/browse`);
        const rootItems = await response.json();
        const rootDirs = rootItems.filter(item => item.isDirectory);
        
        rootDirs.forEach(dir => {
             const li = document.createElement('li');
            li.className = 'list-group-item list-group-item-action directory-item';
            li.dataset.path = dir.path;
            li.innerHTML = `
                <i class="bi bi-caret-right-fill expand-icon"></i>
                <i class="bi bi-hdd"></i> ${dir.name}
            `;
            directoryTree.appendChild(li);
        });

        // Display files from the root
        displayFiles('');
        currentPathInput.value = '/media/';
    });


    /**
     * Handles populating the task form for editing
     */
    async function openEditTaskModal(taskId) {
        try {
            // Fetch all tasks and find the one to edit
            const response = await fetch(`${API_URL}/tasks`);
            if (!response.ok) throw new Error('Failed to fetch tasks for editing');
            const tasks = await response.json();
            const task = tasks.find(t => t.id === taskId);

            if (!task) {
                alert('Error: Task not found.');
                return;
            }
            
            // Populate the form
            document.getElementById('taskName').value = task.name;
            document.getElementById('inputFile').value = task.inputFile;
            document.getElementById('startPosition').value = task.startPosition || '';

            // Show/hide the start position container based on whether it's a playlist
            const isPlaylist = task.inputFile.includes('|');
            document.getElementById('start-position-container').style.display = isPlaylist ? 'none' : 'block';
            
            // Format the startTime for the datetime-local input
            if (task.startTime) {
                 const d = new Date(task.startTime);
                 // Adjust for timezone offset
                 d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                 document.getElementById('startTime').value = d.toISOString().slice(0, 16);
            } else {
                 document.getElementById('startTime').value = '';
            }


            // Store the ID in the form for submission
            addTaskForm.dataset.editingId = taskId;
            
            // Change modal title and button text
            document.getElementById('addTaskModalLabel').textContent = 'Edit Task';
            document.querySelector('#addTaskForm button[type="submit"]').textContent = 'Update Task';

            addTaskModal.show();

        } catch (error) {
            console.error('Error preparing edit modal:', error);
            alert(`Error: ${error.message}`);
        }
    }


    const startPositionContainer = document.getElementById('start-position-container');

    // Show/hide start position field based on input
    inputFile.addEventListener('change', () => {
        const isPlaylist = inputFile.value.includes('|');
        startPositionContainer.style.display = isPlaylist ? 'none' : 'block';
    });
    
    /**
     * Handles the submission of the add/edit task form
     */
    addTaskForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const editingId = addTaskForm.dataset.editingId;
        const taskName = document.getElementById('taskName').value;
        const inputFileVal = document.getElementById('inputFile').value;
        const startTime = document.getElementById('startTime').value;
        const startPosition = document.getElementById('startPosition').value;
        
        const taskData = {
            name: taskName,
            inputFile: inputFileVal,
            startTime: startTime || null,
            startPosition: startPosition || null
        };

        const url = editingId ? `${API_URL}/tasks/${editingId}` : `${API_URL}/tasks`;
        const method = editingId ? 'PUT' : 'POST';

        try {
            const response = await fetch(url, {
                method: method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(taskData)
            });

            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.error || `Failed to ${editingId ? 'update' : 'add'} task`);
            }
            
            addTaskModal.hide();

            // Manually update the local cache and re-render for instant feedback
            if (editingId) {
                 const index = currentTasks.findIndex(t => t.id === editingId);
                 if (index !== -1) currentTasks[index] = await response.json();
            } else {
                 currentTasks.push(await response.json());
            }
            renderDashboard();


        } catch (error) {
            console.error(`Error ${editingId ? 'updating' : 'adding'} task:`, error);
            alert(`Error: ${error.message}`);
        }
    });

    // Reliably reset the form and its state when the modal is closed
    addTaskModalEl.addEventListener('hidden.bs.modal', () => {
        addTaskForm.reset();
        // Clear editing state
        delete addTaskForm.dataset.editingId;
        document.getElementById('addTaskModalLabel').textContent = 'Add New Task';
        document.querySelector('#addTaskForm button[type="submit"]').textContent = 'Save Task';
    });

    const refreshIntervalSlider = document.getElementById('refreshInterval');
    const refreshIntervalValue = document.getElementById('refreshIntervalValue');
    const importFileInput = document.getElementById('importFile');

    // Handle the import file selection
    importFileInput.addEventListener('change', async () => {
        const file = importFileInput.files[0];
        if (!file) return;

        if (!confirm('Are you sure you want to import tasks? This will overwrite all current tasks and stop any running streams.')) {
            importFileInput.value = ''; // Reset the file input
            return;
        }

        const formData = new FormData();
        formData.append('importFile', file);

        try {
            const response = await fetch(`${API_URL}/tasks/import`, {
                method: 'POST',
                body: formData,
            });

            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || 'Failed to import tasks');
            }

            alert(result.message);
            fetchTasks(); // Refresh the dashboard with imported tasks
            bootstrap.Modal.getInstance(document.getElementById('settingsModal')).hide();

        } catch (error) {
            console.error('Error importing tasks:', error);
            alert(`Error: ${error.message}`);
        } finally {
             importFileInput.value = ''; // Reset the file input
        }
    });


    // Update refresh interval display when slider is moved
    refreshIntervalSlider.addEventListener('input', () => {
        refreshIntervalValue.textContent = `${refreshIntervalSlider.value}s`;
    });

    /**
     * Handles saving settings
     */
    settingsForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const formData = new FormData();
        formData.append('theme', themeSelector.value);
        formData.append('logoUrl', logoUrlInput.value);
        formData.append('rtspPort', document.getElementById('rtspPort').value);
        formData.append('rtspUser', document.getElementById('rtspUser').value);
        formData.append('rtspPass', document.getElementById('rtspPass').value);
        formData.append('refreshInterval', refreshIntervalSlider.value);
        formData.append('chartTimeWindow', document.getElementById('chartTimeWindow').value);


        // Append the file if one is selected
        const logoFile = document.getElementById('logoFile').files[0];
        if (logoFile) {
            formData.append('logoFile', logoFile);
        }

        try {
            const response = await fetch(`${API_URL}/config`, {
                method: 'POST',
                body: formData // No 'Content-Type' header, browser sets it automatically for FormData
            });

            if (!response.ok) {
                 const errData = await response.json();
                 throw new Error(errData.error || 'Failed to save settings');
            }

            // Reload config to get new logo path, etc.
            await loadConfig();
            // Explicitly restart intervals with the new value
            setupIntervals();
            
            bootstrap.Modal.getInstance(document.getElementById('settingsModal')).hide();
        } catch (error) {
            console.error('Error saving settings:', error);
            alert(`Error: ${error.message}`);
        }
    });

    /**
     * Applies the selected theme
     */
    const applyTheme = (theme) => {
        if (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
            document.documentElement.setAttribute('data-bs-theme', 'dark');
        } else {
            document.documentElement.setAttribute('data-bs-theme', theme);
        }
    };

    /**
     * Applies the custom logo
     */
    const applyLogo = (url) => {
        if (url) {
            appLogo.src = url;
            appLogo.style.display = 'inline-block';
        } else {
            appLogo.style.display = 'none';
        }
    };


    /**
     * Loads initial configuration
     */
    async function loadConfig() {
        try {
            const response = await fetch(`${API_URL}/config`);
            const config = await response.json();
            
            // Apply general settings
            themeSelector.value = config.theme || 'auto';
            // Only show the logo URL if it's not a local file path
            if (config.logoUrl && !config.logoUrl.startsWith('/uploads/')) {
                logoUrlInput.value = config.logoUrl;
            } else {
                logoUrlInput.value = '';
            }
            applyTheme(config.theme || 'auto');
            applyLogo(config.logoUrl);
            
            // Apply MediaMTX settings
            document.getElementById('rtspPort').value = config.rtspPort || '';
            document.getElementById('rtspUser').value = config.rtspUser || '';
            document.getElementById('rtspPass').value = config.rtspPass || '';
            document.getElementById('chartTimeWindow').value = config.chartTimeWindow || '3600';
            applyTheme(config.theme || 'auto');
            applyLogo(config.logoUrl);
        } catch (error) {
            console.error('Error loading config:', error);
        }
    }


    // --- Task Actions ---

    async function startTask(taskId) {
        try {
            const response = await fetch(`${API_URL}/tasks/${taskId}/start`, { method: 'POST' });
            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.error || 'Failed to start task');
            }
            fetchTasks(); // Refresh view
        } catch (error) {
            console.error('Error starting task:', error);
            alert(`Error: ${error.message}`);
        }
    }

    async function stopTask(taskId) {
        try {
            const response = await fetch(`${API_URL}/tasks/${taskId}/stop`, { method: 'POST' });
            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.error || 'Failed to stop task');
            }
            fetchTasks(); // Refresh view
        } catch (error) {
            console.error('Error stopping task:', error);
            alert(`Error: ${error.message}`);
        }
    }

    async function deleteTask(taskId) {
        if (!confirm('Are you sure you want to permanently delete this task?')) {
            return;
        }
        try {
            // Immediately destroy the player on the frontend
            destroyPlayer(taskId);
            
            const response = await fetch(`${API_URL}/tasks/${taskId}`, { method: 'DELETE' });
            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.error || 'Failed to delete task');
            }
            
            fetchTasks(); // Refresh view
        } catch (error) {
            console.error('Error deleting task:', error);
            alert(`Error: ${error.message}`);
        }
    }
    
    // --- Event Listeners ---

    /**
     * Use event delegation for task buttons
     */
    const cleanAllBtn = document.getElementById('clean-all-btn');

    cleanAllBtn.addEventListener('click', async () => {
        if (!confirm('Are you sure you want to permanently delete ALL tasks? This action cannot be undone.')) {
            return;
        }

        try {
            const response = await fetch(`${API_URL}/tasks/all`, { method: 'DELETE' });
            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.error || 'Failed to delete all tasks');
            }
            fetchTasks(); // Refresh view
        } catch (error) {
            console.error('Error deleting all tasks:', error);
            alert(`Error: ${error.message}`);
        }
    });

    taskDashboard.addEventListener('click', (e) => {
        const target = e.target.closest('button');
        if (!target) return;

        const taskId = target.dataset.taskId;
        if (!taskId) return;

        if (target.classList.contains('start-task-btn')) {
            startTask(taskId);
        } else if (target.classList.contains('stop-task-btn')) {
            stopTask(taskId);
        } else if (target.classList.contains('delete-task-btn')) {
            deleteTask(taskId);
        } else if (target.classList.contains('edit-task-btn')) {
            openEditTaskModal(taskId);
        }
    });

    /**
     * Fetches and displays the application log.
     */
    async function fetchAndDisplayLogs() {
        const logContentEl = document.getElementById('log-content');
        try {
            logContentEl.textContent = 'Loading...';
            const response = await fetch(`${API_URL}/log`);
            if (!response.ok) throw new Error('Failed to fetch log');
            const logText = await response.text();
            logContentEl.textContent = logText;
        } catch (error) {
            console.error('Error fetching log:', error);
            logContentEl.textContent = `Error: ${error.message}`;
        }
    }

    // Set up listeners for the log modal
    logModal.addEventListener('show.bs.modal', fetchAndDisplayLogs);
    refreshLogBtn.addEventListener('click', fetchAndDisplayLogs);


    /**
     * Updates the clock display to show server time.
     */
    let timeOffset = 0;
    async function initializeClock() {
        try {
            const response = await fetch(`${API_URL}/server-time`);
            if (!response.ok) throw new Error('Failed to fetch server time');
            const data = await response.json();
            const serverTime = new Date(data.time);
            const clientTime = new Date();
            timeOffset = serverTime.getTime() - clientTime.getTime();
            
            // Start the clock interval after getting the offset
            setInterval(updateClock, 1000);
            updateClock(); // Initial call
        } catch (error) {
            console.error('Clock sync failed:', error);
            // Fallback to local time
            setInterval(updateClock, 1000);
        }
    }

    function updateClock() {
        const clockDisplay = document.getElementById('clock-display');
        if (clockDisplay) {
            const clientNow = new Date();
            const serverNow = new Date(clientNow.getTime() + timeOffset);
            clockDisplay.textContent = serverNow.toLocaleTimeString();
        }
    }


    // --- Init ---
    let statsInterval;
    let tasksInterval;

    /**
     * Initializes the charts for CPU and RAM.
     */
    function initializeCharts() {
        const createChartConfig = (label) => ({
            type: 'line',
            data: {
                labels: [],
                datasets: [{
                    label: label,
                    data: [],
                    fill: true,
                    borderColor: 'rgb(75, 192, 192)',
                    tension: 0.1,
                    pointRadius: 0, // No points on the line
                }]
            },
            options: {
                scales: {
                    x: {
                        type: 'time',
                        time: {
                            unit: 'minute'
                        },
                        ticks: {
                            display: true
                        },
                        grid: {
                           display: false
                        }
                    },
                    y: {
                        beginAtZero: true,
                        max: 100, // Percentage
                        ticks: {
                            callback: value => `${value}%`
                        }
                    }
                },
                plugins: {
                    legend: {
                        display: false
                    }
                }
            }
        });

        const cpuCtx = document.getElementById('cpu-chart').getContext('2d');
        cpuChart = new Chart(cpuCtx, createChartConfig('CPU Load %'));
        
        const ramCtx = document.getElementById('ram-chart').getContext('2d');
        ramChart = new Chart(ramCtx, createChartConfig('RAM Usage %'));
    }


    function setupIntervals() {
        // Clear any existing intervals
        clearInterval(statsInterval);
        clearInterval(tasksInterval);

        const refreshInterval = parseInt(refreshIntervalSlider.value, 10) * 1000;
        
        // Set new intervals
        statsInterval = setInterval(fetchSystemStats, 2000); // Fetch stats every 2 seconds for smoother graphs
        tasksInterval = setInterval(fetchTasks, refreshInterval);
    }

    loadConfig();
    initializeCharts();
    fetchSystemStats();
    fetchTasks();
    initializeClock();

});
