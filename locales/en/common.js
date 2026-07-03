// en/common.ts
export const common = {
    app: {
        name: "IPRIS",
        subtitle: "Robotic Arm Grasping System",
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