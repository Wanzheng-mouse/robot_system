// en/common.ts
export const common = {
  app: {
    name: "IPRIS",
    subtitle: "Robotic Arm Grasping System",
  },
  "config": {
    "subTabs": {
      "param": "Parameter Config",
      "model": "Model Management",
      "algorithm": "Model Training",
      "template": "Template Library"
    },
    "param": {
      "title": "Parameter Configuration",
      "description": "Fine-tune robot motion dynamics, speed limits, and acceleration profiles.",
      "maxSpeed": "Maximum Speed",
      "speedEco": "Eco Mode (0.2 m/s)",
      "speedBalanced": "Balanced Mode (0.5 m/s)",
      "speedPerformance": "Performance Mode (1.2 m/s)",
      "speedMax": "Max Speed Mode (2.0 m/s)",
      "speedNote": "Higher speeds increase mechanical wear and power consumption.",
      "gripForce": "Gripper Force",
      "gripNote": "Recommended range 20N ~ 80N, too high may damage workpieces.",
      "collisionSensitivity": "Collision Sensitivity",
      "sensitivityLoose": "Loose (Heavy Industrial Environment)",
      "sensitivityStandard": "Standard (Balanced Mode)",
      "sensitivityStrict": "Strict (Human-Robot Collaboration)",
      "adaptiveLoad": "Adaptive Load Balancing",
      "adaptiveLoadDesc": "System is currently optimizing for different loads (avg 2.4kg). Dynamic center of gravity correction is active."
    },
    "model": {
      "title": "Model Management",
      "adminDesc": "Manage detection and segmentation model weights. Administrators can delete models.",
      "viewerDesc": "View currently active models.",
      "adminBadge": "Admin can delete models",
      "currentlyUsing": "Currently Using",
      "allModels": "All Models",
      "otherModels": "Other Models",
      "active": "Active",
      "noPath": "No file path",
      "uploadNewWeights": "Upload New Weights",
      "uploading": "Uploading...",
      "clickToUpload": "Click to upload weight file",
      "supportedFormats": "Supports .pt .pth .onnx .engine .bin",
      "uploadSuccess": "Upload successful",
      "uploadFailed": "Upload failed",
      "unsupportedFormat": "Unsupported file format",
      "deleteConfirm": "Confirm deletion of model \"{{name}}\"? This action cannot be undone.",
      "deleteFailed": "Delete failed",
      "activateFailed": "Activation failed",
      "deactivateFailed": "Deactivation failed",
      "activateTitle": "Activate model",
      "deactivateTitle": "Deactivate model",
      "deleteTitle": "Delete model",
      "deleteActiveWarning": "Active model, switch to another model before deleting",
      "refreshList": "Refresh list",
      "uploadNotice": "Upload Notice:",
      "uploadNoticeDesc": "Only supports .pt, .pth, .onnx, .engine, .bin formats. Uploaded models are saved to the database and will take effect in detection/segmentation tasks after activation.",
      "detectionModel": "Detection Model",
      "segmentationModel": "Segmentation Model"
    }
  },

  "teach": {
    "viewport": {
      "title": "3D Teach Pendant Core"
    },
    "status": {
      "connecting": "Connecting...",
      "connected": "Connected",
      "disconnected": "Disconnected",
      "offline": "Offline",
      "moving": "Moving",
      "online": "Online"
    },
    "panel": {
      "jointTitle": "Joint Precision Parameters",
      "degrees": "Degrees",
      "axis": "Axis J{{num}}",
      "jointControl": "Joint Control System"
    },
    "actions": {
      "resetView": "Reset View",
      "saveDisabled": "Production Mode - Save Disabled",
      "saveWaypoint": "Save Current Waypoint"
    },
    "waypoint": {
      "defaultName": "Waypoint",
      "sequenceTitle": "Waypoint Sequence Log",
      "noWaypoints": "No waypoints saved",
      "robotDisconnected": "Robot not connected",
      "saveSuccess": "Waypoint saved successfully",
      "saveFailed": "Failed to save waypoint, please check robot connection",
      "moveSuccess": "Moved to waypoint",
      "moveFailed": "Failed to move to waypoint"
    },
    "algorithm": {
      "jsonPreview": {
        "loadFailed": "Failed to load"
      },
      "stats": {
        "dataBatches": "Data Batches",
        "totalImages": "Total Images",
        "annotations": "Annotations",
        "trainingSessions": "Training Sessions"
      },
      "upload": {
        "uploadingImages": "Uploading images...",
        "files": "files",
        "dragDrop": "Drag and drop images",
        "supportedFormats": "JPG, PNG, BMP, WebP",
        "selectImages": "Select Images",
        "refresh": "Refresh"
      },
      "dataBatches": {
        "title": "Data Batches",
        "clearAll": "Clear All",
        "noData": "No training data",
        "noDataHint": "Upload images and annotation files to start training",
        "complete": "Complete",
        "incomplete": "Incomplete",
        "images": "images",
        "annotations": "annots",
        "uploadAnnotations": "Upload Annotation JSON",
        "pendingAnnotations": "pending annotations",
        "noFiles": "No files"
      },
      "clearConfirm": {
        "title": "Clear all data?",
        "irreversible": "This action cannot be undone",
        "cancel": "Cancel",
        "confirm": "Confirm Clear"
      },
      "trainingParams": {
        "title": "Training Parameters",
        "epochs": "Epochs",
        "epochsUnit": "epochs",
        "batchSize": "Batch Size",
        "batchSizeUnit": "img/batch",
        "model": "Model",
        "yoloHbbWarning": "HBB model, only supports rectangle annotations (2 points)",
        "trainSet": "Train Set",
        "valSet": "Val Set",
        "testSet": "Test Set",
        "imagesUnit": "imgs",
        "startTraining": "Start Training",
        "stopTraining": "Stop Training",
        "needData": "Please upload training images and annotation files first"
      },
      "trainingProgress": {
        "title": "Training Progress",
        "realtimeSync": "Real-time Sync",
        "waiting": "Waiting to start training",
        "waitingHint": "Configure parameters and click \"Start Training\"",
        "totalProgress": "Total Progress",
        "epoch": "Epoch",
        "loss": "Loss",
        "map": "mAP@0.5",
        "epochProgress": "Epoch Progress",
        "bestWeights": "Best Weights",
        "images": "images",
        "realtimeVisualization": "Real-time Visualization",
        "trainBatch": "Train Batch",
        "valResult": "Val Result",
        "predictResult": "Predict Result",
        "refreshImage": "Refresh Image",
        "generatingImage": "Generating image...",
        "newTraining": "New Training"
      },
      "rightPanel": {
        "history": "Training History",
        "models": "Trained Models"
      },
      "history": {
        "title": "Training Records",
        "total": "Total",
        "preparing": "Preparing",
        "training": "Training",
        "completed": "Completed",
        "failed": "Failed",
        "loading": "Loading...",
        "noRecords": "No training records",
        "noRecordsHint": "Records will appear here after training",
        "trainingSuffix": "Training",
        "epochsUnit": "epochs",
        "imagesUnit": "images",
        "classesUnit": "classes",
        "started": "started",
        "completedStatus": "Completed",
        "downloadWeights": "Download Weights",
        "pageInfo": "Page {{page}}/{{totalPages}}, {{total}} total"
      },
      "models": {
        "title": "Trained Models",
        "loadWeights": "Load Weights",
        "noModels": "No trained models",
        "noModelsHint": "Models will appear here after training",
        "active": "Active",
        "classesUnit": "classes",
        "inputSize": "Input",
        "usedCount": "Used",
        "times": "times",
        "activate": "Activate",
        "deactivate": "Deactivate",
        "download": "Download",
        "delete": "Delete",
        "deleteConfirm": "Confirm deletion of this model? This action cannot be undone.",
        "cancel": "Cancel",
        "confirm": "Confirm"
      },
      "loadWeights": {
        "modalTitle": "Load External Weights",
        "modalDesc": "Register local .pt/.pth/.onnx file as a trained model",
        "weightsPath": "Weights File Path",
        "weightsPathPlaceholder": "e.g.: E:\\models\\my_model.pt",
        "weightsPathHint": "Supports .pt, .pth, .onnx formats",
        "modelName": "Model Name",
        "modelNamePlaceholder": "Leave empty to use filename",
        "numClasses": "Number of Classes",
        "numClassesPlaceholder": "Leave empty for auto-detection",
        "classNames": "Class Names",
        "classNamesPlaceholder": "Comma separated: person,dog,car",
        "cancel": "Cancel",
        "confirm": "Confirm Load",
        "loading": "Loading...",
        "pathRequired": "Please enter weights file path",
        "success": "Weights loaded successfully, added to trained models list",
        "failed": "Failed to load",
        "backendError": "Failed to load, please check backend service"
      }
    },

    "trajectory": {
      "executeSuccess": "Trajectory execution completed",
      "executeFailed": "Trajectory execution failed, please check robot status"
    },
    "errors": {
      "jointMoveFailed": "Failed to send joint movement command",
      "robotNotConnected": "Robot not connected, unable to execute trajectory",
      "timeout": "Motion timeout, please check robot status"
    }
  },
  "userMenu": {
    "online": "Online",
    "messageCenter": "Message Center",
    "changePassword": "Change Password",
    "logout": "Log Out",
    "quickActions": "Quick Actions",
    "clearUnread": "Clear Unread Messages",
    "theme": "Theme",
    "switchToDark": "Switch to Dark Mode",
    "switchToLight": "Switch to Light Mode",
    "support": "Support",
    "about": "About IPRIS",
    "appVersion": "Application Version",
    "realtimeConnection": "Real-Time Connection",
    "connected": "Connected",
    "disconnected": "Disconnected",
    "robot": "Robot",
    "detecting": "Detecting",
    "offline": "Offline"
  },
  "template": {
    "title": "Template Builder",
    "defaultName": "New Template",
    "userLabel": "User: {{username}}",
    "templateLabel": "Template",
    "poseCount": "poses",
    "colors": {
      "red": "Red",
      "orange": "Orange",
      "yellow": "Yellow",
      "green": "Green",
      "cyan": "Cyan",
      "blue": "Blue",
      "purple": "Purple",
      "pink": "Pink",
      "white": "White",
      "gray": "Gray",
      "black": "Black"
    },
    "status": {
      "ready": "System Ready"
    },
    "steps": {
      "target": {
        "title": "🎯 Step 1: Select Target Object",
        "content": [
          "Place the object to be collected on the workbench directly below the camera",
          "Select the color closest to your target object on the right (Red, Blue, Green, etc.)",
          "If your color is not in the list, you can adjust the sliders below",
          "Click 'Next' to continue, the system will automatically identify the selected color region"
        ]
      },
      "range": {
        "title": "📐 Step 2: Set Collection Range",
        "content": [
          "'Sphere Center': The center position of the target object in space (X, Y, Z), this is the reference point for camera shooting",
          "'Sampling Radius': The distance from the camera to the object surface. Include near, medium, and far distances for richer samples",
          "'Sampling Step': The interval between angle samples. Smaller step means more collection points (15° is commonly used)",
          "'Max Polar Angle': The maximum downward tilt angle of the camera. Larger value means richer angles (45° is commonly used)"
        ]
      },
      "generate": {
        "title": "⚡ Step 3: Generate Collection Poses",
        "content": [
          "Click 'Generate Pose List' and the system will automatically calculate all camera positions",
          "The sphere is divided by the set angle, and camera position and angle are calculated at each division point",
          "After calculation, you'll be redirected to 'Pose Preview' to verify the poses are reasonable",
          "If you need to adjust parameters, go back to modify and regenerate"
        ]
      },
      "preview": {
        "title": "👁️ Step 4: Preview Collection Poses",
        "content": [
          "The 3D view on the left shows all camera positions (blue = safe start, red = sample points)",
          "Please confirm: all red points can capture the target object without obstruction",
          "The 'Pose List' on the right shows the specific coordinates [X, Y, Z, Rx, Ry, Rz] for each pose",
          "Once confirmed, click 'Start Collection' to begin the formal collection process"
        ]
      },
      "collect": {
        "title": "📸 Step 5: Start Data Collection",
        "content": [
          "After starting, the robot arm will move to each pose along the planned path",
          "At each pose, the camera will automatically capture an RGB color image and a Depth image",
          "The live view on the left shows what the camera is currently seeing",
          "You can click 'Stop Collection' at any time, collected data will be preserved",
          "After collection, all images are automatically saved to a local folder"
        ]
      },
      "annotate": {
        "title": "🔮 Step 6: Auto Annotation (SAM)",
        "content": [
          "Data from template library collection is automatically loaded here, no manual upload needed",
          "Click 'Start Auto Annotation' and the SAM model will automatically identify targets and generate annotations",
          "Supports both HBB (Horizontal Box) and OBB (Oriented Box) annotation formats",
          "After annotation, files are automatically saved to the training dataset directory",
          "The 'Go to Train' button directly imports the annotated dataset to the model training interface"
        ]
      }
    },
    "target": {
      "realTimeFeed": "Real-time Feed",
      "cameraNotConnected": "Camera Not Connected",
      "placeObjectInBox": "Place target object in the box",
      "selectedColor": "Selected",
      "customColor": "Custom Color",
      "configTitle": "Target Object Configuration",
      "templateName": "Template Name",
      "templateNamePlaceholder": "Enter template name",
      "selectColor": "Select Target Color",
      "colorHint": "Select the closest color, or fine-tune with the sliders below",
      "hue": "Hue (H)",
      "saturation": "Saturation (S)",
      "value": "Value (V)"
    },
    "range": {
      "title": "Collection Space Range",
      "centerX": "Center X (mm)",
      "centerY": "Center Y (mm)",
      "centerZ": "Center Z (mm)",
      "radiusList": "Sampling Radius List (mm)",
      "addRadius": "Add",
      "stepAngle": "Sampling Step (°)",
      "maxPolarAngle": "Max Polar Angle (°)",
      "estimatedPoses": "Estimated Poses",
      "paramDiagram": "Parameter Diagram",
      "paramPreview": "Parameter Preview",
      "centerPoint": "Center Point",
      "samplingSphere": "Sampling Sphere"
    },
    "generate": {
      "title": "Ready to Generate Collection Poses",
      "description": "The system will automatically calculate all camera collection poses based on your parameters",
      "centerCoords": "Center Coordinates",
      "radiusList": "Sampling Radius",
      "stepAngle": "Sampling Step",
      "maxPolarAngle": "Max Polar Angle"
    },
    "preview": {
      "threeDTitle": "3D Pose Preview",
      "sphere": "Sphere",
      "top": "Top",
      "front": "Front",
      "targetObject": "Target Object",
      "safeStart": "Safe Start",
      "samplePoint": "Sample Point",
      "selected": "Selected",
      "interactionHint": "Drag to rotate · Scroll to zoom · Click to select",
      "selectedPose": "Selected Pose",
      "poseList": "Pose List",
      "poseCount": "poses",
      "clickToSelect": "Click a point in the 3D view to view details",
      "morePoses": "{{count}} more poses..."
    },
    "collect": {
      "realtimeMonitor": "Collection Live Monitor",
      "collecting": "Collecting",
      "collectingInProgress": "Collecting...",
      "waitingToStart": "Waiting to start collection",
      "progress": "Progress",
      "deviceStatus": "Device Status Check",
      "robotArm": "Robot Arm",
      "stereoCamera": "Stereo Camera",
      "checking": "Checking...",
      "connected": "Connected",
      "disconnected": "Disconnected",
      "generatePosesFirst": "Please generate poses first",
      "deviceNotReady": "Device not ready",
      "startCollect": "Start Collection",
      "stopCollect": "Stop Collection",
      "collectionRecords": "Collection Records",
      "noRecords": "No collection records",
      "completed": "Completed",
      "failed": "Failed",
      "pending": "Pending",
      "startedAt": "Started at",
      "poses": "poses",
      "collectionFailed": "Collection failed",
      "userStopped": "Stopped by user",
      "collectedInfo": "Collected {{collected}} / {{total}} poses"
    },
    "cluster": {
      "title": "Image Clustering",
      "description": "Perform similarity clustering on collected images, automatically grouping similar images for easier annotation processing.",
      "params": "Clustering Parameters",
      "coarseCenter": "Coarse Center",
      "grayscale": "Grayscale",
      "curve": "Curve",
      "fineCenter": "Fine Center",
      "paramHint": "Range: 0 ~ 1, higher values = stricter clustering",
      "resultTitle": "Clustering Results",
      "centerCount": "Center Count",
      "groupCount": "Group Count",
      "control": "Clustering Control",
      "clustering": "Clustering",
      "startClustering": "Start Clustering"
    },
    "annotate": {
      "datasetInfo": "Dataset Information",
      "imageCount": "Image Count",
      "annotated": "Annotated",
      "pending": "Pending",
      "noDataset": "No dataset available",
      "noDatasetHint": "Please complete Step 5 data collection first",
      "methodTitle": "Annotation Method",
      "samRecommended": "Recommended, best results",
      "grabCutDesc": "Traditional image segmentation algorithm",
      "grabCutNote": "Faster, lower accuracy",
      "formatLabel": "Annotation Format",
      "rotatedBox": "Rotated Box",
      "horizontalBox": "Horizontal Box",
      "progress": "Annotation Progress",
      "annotatedInfo": "Annotated {{annotated}} / {{total}} images",
      "historyTitle": "Annotation History",
      "completed": "Completed",
      "annotating": "Annotating",
      "failed": "Failed",
      "pending": "Pending",
      "images": "images",
      "samModelPath": "SAM Model Path",
      "startAnnotation": "Start Auto Annotation",
      "stopAnnotation": "Stop Annotation",
      "annotationSuffix": "Annotation",
      "annotationFailed": "Annotation failed, please retry",
      "userStopped": "Stopped by user"
    },
    "threeD": {
      "cameraPoseHint": "Camera Pose Indicator",
      "right": "Right",
      "up": "Up",
      "forward": "Forward"
    },
    "actions": {
      "exportConfig": "Export Config",
      "nextRange": "Next: Set Range",
      "prev": "Prev",
      "nextGenerate": "Next: Generate Poses",
      "backToModify": "Back to Modify",
      "generatePoseList": "Generate Pose List",
      "back": "Back",
      "startCollect": "Start Collection",
      "goToCluster": "Go to Clustering",
      "goToAnnotate": "Go to Auto Annotation",
      "backToCollect": "Back to Collection",
      "goToTrain": "Go to Training",
      "exportAnnotations": "Export Annotations"
    },
    "info": {
      "apiTitle": "API Notice",
      "apiDescription": "The template builder system requires coordination with the robot control software. Pose data is transmitted via TCP/IP protocol to the robot controller. Do not enter the robot workspace during collection."
    }
  },
  "task": {
    "defaultTaskName": "Task",
    "stats": {
      "total": "Total Tasks",
      "pending": "Pending",
      "running": "Running",
      "completed": "Completed",
      "failed": "Failed"
    },
    "createTask": {
      "title": "Publish New Task",
      "adminOnly": "Admin only",
      "createNew": "Create New Task",
      "namePlaceholder": "Task name...",
      "zoneA": "Zone A",
      "zoneB": "Zone B",
      "zoneC": "Zone C",
      "conveyor": "Conveyor",
      "highPriority": "High Priority",
      "normal": "Normal",
      "lowPriority": "Low Priority",
      "create": "Create Task",
      "creating": "Creating..."
    },
    "quickHelp": {
      "title": "Quick Help",
      "start": "Start Task",
      "startDesc": "Add task to execution queue",
      "complete": "Complete",
      "completeDesc": "Mark as completed after successful execution",
      "pause": "Pause Task",
      "pauseDesc": "Pause the currently running task",
      "terminate": "Terminate Task",
      "terminateDesc": "Force terminate and mark as failed",
      "delete": "Delete Task",
      "deleteDesc": "Permanently delete task record from database"
    },
    "activeTask": {
      "title": "Active Task",
      "target": "Target",
      "priority": "Priority",
      "normal": "Normal",
      "progress": "Progress",
      "complete": "Complete",
      "maintenance": "Maintenance Mode",
      "terminate": "Terminate"
    },
    "tabs": {
      "all": "All",
      "pending": "Pending",
      "running": "Running",
      "completed": "Completed"
    },
    "list": {
      "title": "Job Queue",
      "items": "items",
      "searchPlaceholder": "Search...",
      "exportCsv": "Export CSV",
      "exportJson": "Export JSON",
      "loading": "Loading task data...",
      "noTasks": "No tasks",
      "noTasksHint": "Create a new task to get started",
      "noTasksFilter": "No \"{{tab}}\" tasks",
      "createTask": "Create a task",
      "highPriority": "High Priority",
      "operator": "Operator",
      "progress": "Progress"
    },
    "actions": {
      "start": "Start",
      "complete": "Complete",
      "terminate": "Terminate",
      "delete": "Delete",
      "manualTerminated": "Manually terminated"
    },
    "deleteConfirm": {
      "message": "Confirm delete task \"{{name}}\"? This action cannot be undone.",
      "cancel": "Cancel",
      "confirm": "Confirm Delete"
    },
    "pagination": {
      "info": "Total {{total}}, Page {{page}} / {{totalPages}}"
    },
    "export": {
      "name": "Name",
      "type": "Type",
      "target": "Target",
      "status": "Status",
      "priority": "Priority",
      "description": "Description",
      "createdAt": "Created At"
    }
  },
  header: {
    "robotStatus": {
      "detecting": "Detecting...",
      "online": "System Online",
      "offline": "System Offline",
      "mode": "Mode",
      "production": "Production",
      "maintenance": "Maintenance",
      "memory": "Memory",
      "temperature": "Temperature"
    },
    tabLabelMap: {
      "monitor": "Visualization Monitoring",
      "teach": "Teach Pendant Control",
      "config": "System Configuration",
      "task": "Task Management",
      "log": "Diagnostic Logs"
    },
    roleLabelMap: {
      "admin": "System Administrator",
      "operator": "Field Operator",
      "engineer": "Technical Engineer"
    }
  },
  sidebar: {
    navigationMenu: "Navigation Menu",

    monitor: "Visual Monitoring",
    teach: "Teach Pendant Control",
    config: "System Configuration",
    task: "Task Management",
    log: "Diagnostic Logs",

    configParam: "Parameter Configuration",
    configModel: "Model Management",
    configTraining: "Model Training",
    configTemplate: "Template Library",

    monitorVideo: "Video Monitoring",
    monitorAlgorithm: "Algorithm Monitoring",

    systemNotice: "System Notice",
  },

  login: {
    app: {
      name: "IPRIS",
      subtitle: "Robotic Arm Random Grasping System",
    },

    roles: {
      admin: {
        label: "System Administrator",
        subLabel: "System governance and access audit",
        short: "Admin",
        placeholder: "Enter username",
      },
      operator: {
        label: "Field Operator",
        subLabel: "Production execution and real-time monitoring",
        short: "Operator",
        placeholder: "Enter username",
      },
      engineer: {
        label: "Technical Engineer",
        subLabel: "Algorithm debugging and technical maintenance",
        short: "Engineer",
        placeholder: "Enter username",
      },
    },

    form: {
      accountLabel: "{{role}} Account",
      passwordLabel: "Authorization Credential Key",
      passwordPlaceholder: "Enter password",
      submitAs: "Authorize as {{role}}",
      showPassword: "Show password",
      hidePassword: "Hide password",
    },

    status: {
      backendConnected: "Backend database connected",
      searchingDatabase: "Searching core database...",
    },

    errors: {
      databaseUnavailable: "Unable to connect to the database service. Please make sure server.js is running.",
      loginFailed: "Login verification failed",
      networkError: "Network connection error. Unable to access the backend API.",
    },
  },

  notice: {
    header: {
      title: "System Notices",
      subtitle: "System Notification",
      count: "{{count}} notices",
      close: "Close notices",
    },

    types: {
      security: "Security",
      urgent: "Urgent",
      update: "Update",
      info: "Info",
      success: "Maintenance",
    },

    hero: {
      important: "Important Notice",
    },

    actions: {
      dismissForSession: "Do not remind me again this session",
      viewLater: "View later",
      acknowledge: "Got it",
    },

    time: {
      justNow: "Just now",
      minutesAgo: "{{count}} min ago",
      hoursAgo: "{{count}} hr ago",
      daysAgo: "{{count}} days ago",
    },

    fallback: {
      publisher: "IPRIS Lab",
    },

    items: {
      securityGuideline: {
        title: "Safety Notice",
        content: "Do not share your account information with others. Before operating the robotic arm, confirm that the surrounding environment is safe and wear the required protective equipment.",
      },
      emergencyStop: {
        title: "Operation Reminder: Emergency Stop",
        content: "In an emergency, click the Emergency Stop button to immediately stop all robotic arm movements. After recovery, the joints must be initialized again.",
      },
      systemVersion: {
        title: "System Version v1.0.0",
        content: "The current system version is v1.0.0, built on 2026-05-29. Several monitoring metrics and diagnostic log category views have been added.",
      },
      maintenanceMode: {
        title: "Maintenance Mode",
        content: "Maintenance mode can bypass some safety restrictions for deep debugging. It is only available to authorized engineers and requires secondary confirmation.",
      },
      robotModel: {
        title: "Device Model",
        content: "The robotic arm currently connected and controlled by this system is the Fairino FR collaborative robotic arm.",
      },
      labAffiliation: {
        title: "Laboratory Affiliation",
        content: "This system belongs to the IPRIS Laboratory of University of Jinan and is protected by intellectual property rights. Unauthorized distribution or commercial use is prohibited.",
      },
      techSupport: {
        title: "Technical Support",
        content: "For operational questions, system faults, or technical cooperation requests, please contact the relevant laboratory representative.",
      },
    },
  },
  "monitor": {
    "actions": {
      "pause": "Pause",
      "resume": "Resume",
      "cancel": "Cancel",
      "refresh": "Refresh",
      "close": "Close",
      "startAlgorithm": "Start Algorithm Module",
      "productionBlocked": "Execution disabled in production mode"
    },
    "execution": {
      "running": "Running",
      "paused": "Paused",
      "steps": {
        "detect": "Detect",
        "select": "Select",
        "segment": "Segment",
        "execute": "Execute"
      }
    },
    "tasks": {
      "types": {
        "grasp": "Grasp Task",
        "place": "Stacking Task",
        "inspect": "Scan Task",
        "loop": "Loop Task"
      }
    },
    "labels": {
      "activeNode": "Current Active Node"
    },
    "emergency": {
      "confirm": "Are you sure you want to trigger emergency stop?",
      "triggered": "Emergency stop triggered",
      "failed": "Emergency stop failed",
      "requestFailed": "Emergency stop request failed",
      "stop": "Emergency Stop"
    },
    "video": {
      "title": "Video Monitoring",
      "subtitle": "Real-time Preview"
    },
    "camera": {
      "select": "Select Camera",
      "global": "Global Camera",
      "local": "Local Camera",
      "notSelected": "Not selected",
      "selectCamera": "Select camera",
      "detectedCount": "{{count}} detected",
      "inUse": "In use",
      "noCamera": "No camera detected"
    },
    "config": {
      "currentConfig": "Current System Configuration",
      "teachPendant": "Teach Pendant"
    },
    "robot": {
      "connecting": "Connecting...",
      "online": "Online",
      "offline": "Offline"
    },
    "resultsPanel": {
      "title": "Algorithm Execution Results",
      "saved": "Saved",
      "node": "Node",
      "metrics": "Metrics",
      "algorithmNode": "Algorithm Node",
      "beijingTime": "Beijing Time",
      "endOfFlow": "End Of Flow"
    },
    "history": {
      "trace": "Trace Records",
      "loadingTime": "Loading time...",
      "noHistoryTime": "No history time",
      "resetDefault": "Restore default state"
    },
    "drawer": {
      "title": "Inference Node Sequence Configuration",
      "subtitle": "Algorithm Execution Module",
      "algorithmModule": "Algorithm Module",
      "sequenceConfig": "Inference Node Sequence Configuration"
    },
    "phases": {
      "perception": "Perception",
      "planning": "Planning",
      "execution": "Execution"
    },
    "results": {
      "pending": "Pending",
      "success": "Success",
      "failed": "Failed",
      "mockFailed": "Failed (Mock)"
    },
    "processing": {
      "syncing": "Synchronizing commands...",
      "startingFullFlow": "Starting full workflow...",
      "runningDetection": "Running target detection...",
      "preparingSelection": "Preparing target selection...",
      "preparingSegmentation": "Preparing target segmentation...",
      "preparingPose": "Preparing pose estimation...",
      "detectingCandidates": "Detecting candidate targets...",
      "calculatingSelection": "Calculating target selection...",
      "runningSegmentation": "Running target segmentation...",
      "runningPose": "Running pose estimation...",
      "runningManualSelection": "Running manual selection...",
      "confirmingTarget": "Confirming target..."
    },
    "modes": {
      "fullAuto": {
        "title": "Full Auto",
        "longTitle": "Full-Process Automatic Inference Mode",
        "desc": "Full lifecycle automation",
        "longDesc": "Start intelligent collaborative scheduling and automatically connect 12 algorithm nodes to complete the full grasping workflow from visual perception to robotic execution."
      },
      "targetDetection": {
        "title": "Target Detection",
        "desc": "Extract feature objects from the image."
      },
      "targetSelection": {
        "title": "Target Selection",
        "desc": "Lock the grasping target."
      },
      "targetSegmentation": {
        "title": "Target Segmentation",
        "desc": "Extract pixel-level contours."
      },
      "poseEstimation": {
        "title": "Pose Estimation",
        "desc": "Calculate the 6-DOF pose."
      },
      "ikSolver": {
        "title": "IK Solver",
        "desc": "Convert pose into joint angles."
      },
      "viewAlignment": {
        "title": "View Alignment",
        "desc": "Adjust the end effector."
      },
      "viewMatching": {
        "title": "View Matching",
        "desc": "Calibrate visual errors."
      },
      "pathPlanning": {
        "title": "Path Planning",
        "desc": "Generate collision-free trajectories."
      },
      "graspPoint": {
        "title": "Grasp Point Selection",
        "desc": "Determine stable contact points."
      },
      "poseTuning": {
        "title": "Pose Fine-Tuning",
        "desc": "Apply feedback compensation."
      },
      "grasp": {
        "title": "Grasp",
        "desc": "Execute the closing action."
      },
      "place": {
        "title": "Place",
        "desc": "Place or stack the object."
      }
    },
    "metrics": {
      "confidence": "Confidence",
      "duration": "Duration",
      "model": "Model",
      "detectionModel": "Detection Model",
      "segmentMethod": "Segmentation Method",
      "maskArea": "Mask Area",
      "selectedTarget": "Selected Target",
      "manualSelected": "Manual Selection",
      "selectionMode": "Selection Mode",
      "similarity": "Similarity",
      "position": "Position",
      "estimationMethod": "Estimation Method",
      "template": "Template",
      "indicator": "Metric"
    },
    "values": {
      "autoSelection": "Auto Selection",
      "manualSelection": "Manual Selection",
      "auto": "Auto",
      "manual": "Manual",
      "unknown": "Unknown",
      "noRunRecord": "No run record",
      "electronicComponent": "Electronic Component",
      "target": "Target"
    },
    "models": {
      "yolo26Desc": "Lightweight real-time detection model",
      "xnetDesc": "High-precision detection model"
    },
    "selectionModes": {
      "auto": {
        "name": "Automatic Selection",
        "desc": "The algorithm automatically selects the optimal target based on the grayscale centroid outlier rule."
      },
      "manual": {
        "name": "Manual Selection",
        "desc": "After detection, the user clicks to select the target."
      }
    },
    "segmentMethods": {
      "sam": {
        "desc": "Segment Anything Model, high-precision semantic segmentation."
      },
      "grabCut": {
        "desc": "Traditional OpenCV segmentation algorithm with fast execution."
      },
      "registration": {
        "name": "Point Cloud Registration",
        "desc": "FPFH + RANSAC + GICP point cloud template segmentation."
      }
    },
    "poseMethods": {
      "imageSimilarity": {
        "name": "Image Similarity Pose Estimation",
        "desc": "After target segmentation, NCC similarity matching is performed between the segmented ROI and the template mask to output the target center and angle."
      }
    },
    "manualSelection": {
      "title": "Manual Target Selection",
      "debugInfo": "Debug Info",
      "detectedClickTarget": "Detection completed · Click to select a target",
      "clickBoxToSelect": "Click a detection box to select the target",
      "detectedTargets": "Detected Targets ({{count}})"
    }
  },
};