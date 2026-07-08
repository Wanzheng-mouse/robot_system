import { title } from "framer-motion/client";

export const common = {
  app: {
    name: "IPRIS",
    subtitle: "机械臂抓取系统",
  },
  "teach": {
    "viewport": {
      "title": "三维示教核心"
    },
    "status": {
      "connecting": "连接中...",
      "connected": "已连接",
      "disconnected": "未连接",
      "offline": "离线",
      "moving": "运动中",
      "online": "在线"
    },
    "panel": {
      "jointTitle": "关节精密参数",
      "degrees": "度",
      "axis": "轴 J{{num}}",
      "jointControl": "关节控制系统"
    },
    "actions": {
      "resetView": "重置视角",
      "saveDisabled": "生产模式禁止保存",
      "saveWaypoint": "保存当前路点"
    },
    "waypoint": {
      "defaultName": "路点",
      "sequenceTitle": "路点序列记录",
      "noWaypoints": "暂无保存的路点",
      "robotDisconnected": "机械臂未连接",
      "saveSuccess": "路点保存成功",
      "saveFailed": "保存路点失败，请检查机械臂连接",
      "moveSuccess": "已移动到路点",
      "moveFailed": "移动到路点失败"
    },
    "trajectory": {
      "executeSuccess": "轨迹执行完成",
      "executeFailed": "轨迹执行失败，请检查机械臂状态"
    },
    "errors": {
      "jointMoveFailed": "关节运动指令发送失败",
      "robotNotConnected": "机械臂未连接，无法执行轨迹",
      "timeout": "运动超时，请检查机械臂状态"
    }
  },
  "userMenu": {
    "online": "在线",
    "messageCenter": "消息中心",
    "changePassword": "修改密码",
    "logout": "退出登录",
    "quickActions": "快捷操作",
    "clearUnread": "清空未读消息",
    "theme": "主题切换",
    "switchToDark": "切换到暗色",
    "switchToLight": "切换到亮色",
    "support": "支持",
    "about": "关于 IPRIS",
    "appVersion": "应用版本",
    "realtimeConnection": "实时连接",
    "connected": "已连接",
    "disconnected": "已断开",
    "robot": "机械臂",
    "detecting": "检测中",
    "offline": "离线"
  },
  "config": {
    "subTabs": {
      "param": "参数配置",
      "model": "模型管理",
      "algorithm": "模型训练",
      "template": "模板库"
    },
    "param": {
      "title": "参数配置",
      "description": "微调机械臂的运动动态、速度限制和加速度配置文件。",
      "maxSpeed": "最大运行速度",
      "speedEco": "节能模式 (0.2 m/s)",
      "speedBalanced": "最佳平衡 (0.5 m/s)",
      "speedPerformance": "高性能模式 (1.2 m/s)",
      "speedMax": "极速模式 (2.0 m/s)",
      "speedNote": "更高的速度会增加机械磨损和功耗。",
      "gripForce": "夹爪闭合力矩",
      "gripNote": "建议范围 20N ~ 80N，过高可能损坏工件。",
      "collisionSensitivity": "碰撞感应灵敏度",
      "sensitivityLoose": "宽松 (重型工业环境)",
      "sensitivityStandard": "标准 (平衡模式)",
      "sensitivityStrict": "严格 (人机协作环境)",
      "adaptiveLoad": "自适应负载均衡",
      "adaptiveLoadDesc": "系统当前正针对不同负载进行优化（平均 2.4kg）。动态重心校正功能已激活。"
    },
    "model": {
      "title": "模型管理",
      "adminDesc": "管理检测和分割模型权重，管理员可删除模型",
      "viewerDesc": "查看当前激活模型",
      "adminBadge": "管理员可删除模型",
      "currentlyUsing": "当前使用",
      "allModels": "所有模型",
      "otherModels": "其他模型",
      "active": "使用中",
      "noPath": "无路径文件",
      "uploadNewWeights": "上传新权重",
      "uploading": "上传中...",
      "clickToUpload": "点击上传权重文件",
      "supportedFormats": "支持 .pt .pth .onnx .engine .bin",
      "uploadSuccess": "上传成功",
      "uploadFailed": "上传失败",
      "unsupportedFormat": "不支持的文件格式",
      "deleteConfirm": "确认删除模型 \"{{name}}\" 吗？此操作不可恢复。",
      "deleteFailed": "删除失败",
      "activateFailed": "激活失败",
      "deactivateFailed": "取消激活失败",
      "activateTitle": "激活使用",
      "deactivateTitle": "取消激活",
      "deleteTitle": "删除模型",
      "deleteActiveWarning": "当前激活模型，先切换其他模型后再删除",
      "refreshList": "刷新列表",
      "uploadNotice": "上传须知：",
      "uploadNoticeDesc": "仅支持 .pt、.pth、.onnx、.engine、.bin 格式。上传后自动保存到模型数据库，激活后将在检测/分割任务中生效。",
      "detectionModel": "目标检测模型",
      "segmentationModel": "目标分割模型"
    }
  },
  "algorithm": {
    "jsonPreview": {
      "loadFailed": "加载失败"
    },
    "stats": {
      "dataBatches": "数据批次",
      "totalImages": "图片总数",
      "annotations": "标注文件",
      "trainingSessions": "训练会话"
    },
    "upload": {
      "uploadingImages": "正在上传图片...",
      "files": "个文件",
      "dragDrop": "拖放图片上传",
      "supportedFormats": "JPG、PNG、BMP、WebP",
      "selectImages": "选择图片",
      "refresh": "刷新"
    },
    "dataBatches": {
      "title": "数据批次",
      "clearAll": "清空全部",
      "noData": "暂无训练数据",
      "noDataHint": "上传图片和标注文件以开始训练",
      "complete": "完整",
      "incomplete": "不完整",
      "images": "图",
      "annotations": "标",
      "uploadAnnotations": "上传标注 JSON",
      "pendingAnnotations": "张待标注",
      "noFiles": "暂无文件"
    },
    "clearConfirm": {
      "title": "确认清空所有数据？",
      "irreversible": "此操作不可恢复",
      "cancel": "取消",
      "confirm": "确认清空"
    },
    "trainingParams": {
      "title": "训练参数",
      "epochs": "Epoch 数量",
      "epochsUnit": "轮",
      "batchSize": "Batch Size",
      "batchSizeUnit": "张/批",
      "model": "模型",
      "yoloHbbWarning": "HBB模型，仅支持矩形标注（2点）",
      "trainSet": "训练集",
      "valSet": "验证集",
      "testSet": "测试集",
      "imagesUnit": "张",
      "startTraining": "开始训练",
      "stopTraining": "停止训练",
      "needData": "请先上传训练图片和标注文件"
    },
    "trainingProgress": {
      "title": "训练进度",
      "realtimeSync": "实时同步",
      "waiting": "等待开始训练",
      "waitingHint": "配置参数并点击\"开始训练\"",
      "totalProgress": "总进度",
      "epoch": "Epoch",
      "loss": "Loss",
      "map": "mAP@0.5",
      "epochProgress": "Epoch 进度",
      "bestWeights": "最佳权重",
      "images": "张图",
      "realtimeVisualization": "实时可视化",
      "trainBatch": "训练批",
      "valResult": "验证结果",
      "predictResult": "预测结果",
      "refreshImage": "刷新图片",
      "generatingImage": "正在生成图像...",
      "newTraining": "新一轮训练"
    },
    "rightPanel": {
      "history": "训练历史",
      "models": "已训练模型"
    },
    "history": {
      "title": "训练记录",
      "total": "总计",
      "preparing": "准备",
      "training": "训练",
      "completed": "完成",
      "failed": "失败",
      "loading": "加载中...",
      "noRecords": "暂无训练记录",
      "noRecordsHint": "完成训练后将显示在这里",
      "trainingSuffix": "训练",
      "epochsUnit": "轮",
      "imagesUnit": "张图",
      "classesUnit": "类",
      "started": "开始",
      "completedStatus": "完成",
      "downloadWeights": "下载权重",
      "pageInfo": "第{{page}}/{{totalPages}}页，共{{total}}条"
    },
    "models": {
      "title": "已训练模型",
      "loadWeights": "加载权重",
      "noModels": "暂无已训练模型",
      "noModelsHint": "训练完成后模型将显示在这里",
      "active": "激活",
      "classesUnit": "类",
      "inputSize": "输入",
      "usedCount": "使用",
      "times": "次",
      "activate": "激活",
      "deactivate": "取消激活",
      "download": "下载",
      "delete": "删除",
      "deleteConfirm": "确认删除此模型？此操作不可恢复。",
      "cancel": "取消",
      "confirm": "确认"
    },
    "loadWeights": {
      "modalTitle": "加载外部权重文件",
      "modalDesc": "将本地 .pt/.pth/.onnx 文件注册为已训练模型",
      "weightsPath": "权重文件路径",
      "weightsPathPlaceholder": "例如: E:\\models\\my_model.pt",
      "weightsPathHint": "支持 .pt、.pth、.onnx 等格式",
      "modelName": "模型名称",
      "modelNamePlaceholder": "留空则使用文件名",
      "numClasses": "类别数量",
      "numClassesPlaceholder": "留空自动检测",
      "classNames": "类别名称",
      "classNamesPlaceholder": "用英文逗号分隔，例如: person,dog,car",
      "cancel": "取消",
      "confirm": "确认加载",
      "loading": "加载中...",
      "pathRequired": "请输入权重文件路径",
      "success": "权重加载成功，已添加到已训练模型列表",
      "failed": "加载失败",
      "backendError": "加载失败，请检查后端服务"
    }
  },
  "template": {
    "title": "模板构建",
    "defaultName": "新模板",
    "userLabel": "用户：{{username}}",
    "templateLabel": "模板",
    "poseCount": "个位姿",
    "colors": {
      "red": "红色",
      "orange": "橙色",
      "yellow": "黄色",
      "green": "绿色",
      "cyan": "青色",
      "blue": "蓝色",
      "purple": "紫色",
      "pink": "粉色",
      "white": "白色",
      "gray": "灰色",
      "black": "黑色"
    },
    "status": {
      "ready": "系统就绪"
    },
    "steps": {
      "target": {
        "title": "🎯 第一步：选择采集目标",
        "content": [
          "请将要采集的物体放置在相机正下方的工作台上",
          "在右侧选择目标物体最接近的颜色（红色、蓝色、绿色等）",
          "如果颜色列表中没有您需要的，可以拖动下方的滑块进行调整",
          "点击\"下一步\"继续，系统会自动识别您选中的颜色区域"
        ]
      },
      "range": {
        "title": "📐 第二步：设置采集范围",
        "content": [
          "「球心坐标」：目标物体在空间中的中心位置（X、Y、Z），这是相机拍摄物体时的参照点",
          "「采样半径」：相机距离物体表面的距离。建议包含近、中、远三个距离，距离越多样本越丰富",
          "「采样步长」：角度采样的间隔大小。步长越小，采集的点越多（15° 为常用值）",
          "「最大极角」：相机向下倾斜的最大角度。值越大，采集角度越丰富（45° 为常用值）"
        ]
      },
      "generate": {
        "title": "⚡ 第三步：生成采集位姿",
        "content": [
          "点击「生成位姿列表」按钮，系统会自动根据您的参数计算所有相机位置",
          "生成公式：将球面按设定角度分割，在每个分割点上计算相机应有的位置和角度",
          "计算完成后自动跳转到「位姿预览」页面，您可以检查位姿是否合理",
          "如需调整参数，可返回上一步修改后重新生成"
        ]
      },
      "preview": {
        "title": "👁️ 第四步：预览采集位姿",
        "content": [
          "左侧 3D 视图展示了相机将要移动到的所有位置（蓝色为安全起点，红色为采样点）",
          "请确认：所有红色点都能拍摄到目标物体，相机前方没有遮挡物",
          "右侧「位姿列表」展示了每个位姿的具体坐标 [X, Y, Z, Rx, Ry, Rz]",
          "确认无误后，点击「开始采集」进入正式采集流程"
        ]
      },
      "collect": {
        "title": "📸 第五步：开始数据采集",
        "content": [
          "采集开始后，机械臂将按照规划好的路径依次移动到每个位姿",
          "在每个位姿停下时，相机会自动拍摄一张 RGB 彩色图和一张 Depth 深度图",
          "左侧实时画面可监控当前相机拍摄到的画面",
          "采集过程中可随时点击「停止采集」终止，当前已采集的数据会保留",
          "采集完成后，所有图片会自动保存到本地文件夹"
        ]
      },
      "annotate": {
        "title": "🔮 第六步：自动标注（SAM）",
        "content": [
          "模板库采集的数据会自动加载到这里，无需手动上传",
          "点击「开始自动标注」，SAM 模型将自动识别图像中的目标并生成标注文件",
          "支持 HBB（水平框）和 OBB（旋转框）两种标注格式",
          "标注完成后，标注文件会自动保存到训练数据集目录，可直接用于模型训练",
          "「前往训练」按钮可直接将标注好的数据集导入模型训练界面"
        ]
      }
    },
    "target": {
      "realTimeFeed": "实时画面",
      "cameraNotConnected": "相机未连接",
      "placeObjectInBox": "将目标物体置于框内",
      "selectedColor": "已选",
      "customColor": "自定义颜色",
      "configTitle": "目标物体配置",
      "templateName": "模板名称",
      "templateNamePlaceholder": "输入模板名称",
      "selectColor": "选择目标颜色",
      "colorHint": "选择最接近的颜色，也可用下方滑块微调",
      "hue": "色调 (H)",
      "saturation": "饱和度 (S)",
      "value": "亮度 (V)"
    },
    "range": {
      "title": "采集空间范围",
      "centerX": "球心 X (mm)",
      "centerY": "球心 Y (mm)",
      "centerZ": "球心 Z (mm)",
      "radiusList": "采样半径列表 (mm)",
      "addRadius": "添加",
      "stepAngle": "采样步长 (°)",
      "maxPolarAngle": "最大极角 (°)",
      "estimatedPoses": "预估位姿数量",
      "paramDiagram": "参数示意图",
      "paramPreview": "参数预览",
      "centerPoint": "球心",
      "samplingSphere": "采样球面"
    },
    "generate": {
      "title": "准备生成采集位姿",
      "description": "系统将根据您的参数配置，自动计算所有相机采集位姿",
      "centerCoords": "球心坐标",
      "radiusList": "采样半径",
      "stepAngle": "采样步长",
      "maxPolarAngle": "最大极角"
    },
    "preview": {
      "threeDTitle": "3D 位姿预览",
      "sphere": "球面",
      "top": "俯视",
      "front": "侧视",
      "targetObject": "目标物体",
      "safeStart": "安全起点",
      "samplePoint": "采样点",
      "selected": "已选中",
      "interactionHint": "鼠标拖拽旋转 · 滚轮缩放 · 点击选点",
      "selectedPose": "选中的位姿",
      "poseList": "位姿列表",
      "poseCount": "个",
      "clickToSelect": "点击 3D 视图中的点查看详情",
      "morePoses": "还有 {{count}} 个位姿..."
    },
    "collect": {
      "realtimeMonitor": "采集实时监控",
      "collecting": "采集中",
      "collectingInProgress": "正在采集...",
      "waitingToStart": "等待开始采集",
      "progress": "进度",
      "deviceStatus": "设备状态检查",
      "robotArm": "机械臂",
      "stereoCamera": "双目相机",
      "checking": "检查中...",
      "connected": "已连接",
      "disconnected": "未连接",
      "generatePosesFirst": "请先生成位姿",
      "deviceNotReady": "设备未就绪",
      "startCollect": "开始采集",
      "stopCollect": "停止采集",
      "collectionRecords": "采集记录",
      "noRecords": "暂无采集记录",
      "completed": "已完成",
      "failed": "失败",
      "pending": "等待",
      "startedAt": "开始于",
      "poses": "个位姿",
      "collectionFailed": "采集失败",
      "userStopped": "用户停止",
      "collectedInfo": "已采集 {{collected}} / {{total}} 个位姿"
    },
    "cluster": {
      "title": "图像聚类",
      "description": "对采集的图像进行相似性聚类，自动将相似图像分组，便于后续标注处理。",
      "params": "聚类参数",
      "coarseCenter": "粗类心",
      "grayscale": "灰度",
      "curve": "曲线",
      "fineCenter": "精类心",
      "paramHint": "参数范围: 0 ~ 1，数值越大聚类越严格",
      "resultTitle": "聚类结果",
      "centerCount": "类心数量",
      "groupCount": "分组数量",
      "control": "聚类控制",
      "clustering": "聚类中",
      "startClustering": "开始聚类"
    },
    "annotate": {
      "datasetInfo": "数据集信息",
      "imageCount": "图像数量",
      "annotated": "已标注",
      "pending": "待标注",
      "noDataset": "暂无可用数据集",
      "noDatasetHint": "请先完成步骤5的数据采集",
      "methodTitle": "标注方法",
      "samRecommended": "推荐使用，效果最佳",
      "grabCutDesc": "传统图像分割算法",
      "grabCutNote": "速度较快，精度一般",
      "formatLabel": "标注格式",
      "rotatedBox": "旋转框",
      "horizontalBox": "水平框",
      "progress": "标注进度",
      "annotatedInfo": "已标注 {{annotated}} / {{total}} 张图像",
      "historyTitle": "标注历史",
      "completed": "已完成",
      "annotating": "标注中",
      "failed": "失败",
      "pending": "等待",
      "images": "张",
      "samModelPath": "SAM 模型路径",
      "startAnnotation": "开始自动标注",
      "stopAnnotation": "停止标注",
      "annotationSuffix": "标注",
      "annotationFailed": "标注失败，请重试",
      "userStopped": "用户停止"
    },
    "threeD": {
      "cameraPoseHint": "相机姿态示意",
      "right": "右",
      "up": "上",
      "forward": "前"
    },
    "actions": {
      "exportConfig": "导出配置",
      "nextRange": "下一步：设置范围",
      "prev": "上一步",
      "nextGenerate": "下一步：生成位姿",
      "backToModify": "返回修改",
      "generatePoseList": "生成位姿列表",
      "back": "返回",
      "startCollect": "开始采集",
      "goToCluster": "前往聚类",
      "goToAnnotate": "前往自动标注",
      "backToCollect": "返回采集",
      "goToTrain": "前往训练",
      "exportAnnotations": "导出标注文件"
    },
    "info": {
      "apiTitle": "接口说明",
      "apiDescription": "模板构建系统需要与机械臂控制软件配合使用。位姿数据通过 TCP/IP 协议传输到机械臂控制器。采集过程中请勿进入机械臂工作区域。"
    }
  },
  "task": {
    "defaultTaskName": "任务",
    "stats": {
      "total": "总任务",
      "pending": "待执行",
      "running": "执行中",
      "completed": "已完成",
      "failed": "失败"
    },
    "createTask": {
      "title": "发布新任务",
      "adminOnly": "仅管理员可操作",
      "createNew": "创建新任务",
      "namePlaceholder": "任务名称...",
      "zoneA": "区域 A",
      "zoneB": "区域 B",
      "zoneC": "区域 C",
      "conveyor": "输送线",
      "highPriority": "高优先级",
      "normal": "普通",
      "lowPriority": "低优先级",
      "create": "创建任务",
      "creating": "创建中..."
    },
    "quickHelp": {
      "title": "操作说明",
      "start": "启动任务",
      "startDesc": "将任务投入执行队列，开始处理",
      "complete": "确认完成",
      "completeDesc": "任务执行成功后标记为已完成",
      "pause": "暂停任务",
      "pauseDesc": "暂停当前运行中的任务",
      "terminate": "终止任务",
      "terminateDesc": "强制终止并标记为失败状态",
      "delete": "删除任务",
      "deleteDesc": "从数据库中永久删除任务记录"
    },
    "activeTask": {
      "title": "活动任务",
      "target": "目标",
      "priority": "优先级",
      "normal": "普通",
      "progress": "执行进度",
      "complete": "确认完成",
      "maintenance": "维护中",
      "terminate": "终止"
    },
    "tabs": {
      "all": "全部",
      "pending": "待执行",
      "running": "执行中",
      "completed": "已完成"
    },
    "list": {
      "title": "作业队列",
      "items": "条",
      "searchPlaceholder": "搜索...",
      "exportCsv": "导出 CSV",
      "exportJson": "导出 JSON",
      "loading": "正在加载任务数据...",
      "noTasks": "暂无任务数据",
      "noTasksHint": "创建新任务开始使用",
      "noTasksFilter": "当前没有\"{{tab}}\"的任务",
      "createTask": "创建一个任务",
      "highPriority": "高优先",
      "operator": "操作员",
      "progress": "进度"
    },
    "actions": {
      "start": "启动",
      "complete": "确认完成",
      "terminate": "终止",
      "delete": "删除",
      "manualTerminated": "手动终止"
    },
    "deleteConfirm": {
      "message": "确认删除任务 \"{{name}}\"？此操作不可恢复。",
      "cancel": "取消",
      "confirm": "确认删除"
    },
    "pagination": {
      "info": "共 {{total}} 条，第 {{page}} / {{totalPages}} 页"
    },
    "export": {
      "name": "名称",
      "type": "类型",
      "target": "目标",
      "status": "状态",
      "priority": "优先级",
      "description": "描述",
      "createdAt": "创建时间"
    }
  },
  header: {
    "robotStatus": {
      "detecting": "检测中...",
      "online": "系统在线",
      "offline": "系统离线",
      "mode": "模式",
      "production": "生产",
      "maintenance": "维护",
      "memory": "内存",
      "temperature": "温度"
    },
    tabLabelMap: {
      "monitor": "可视化监控",
      "teach": "示教器控制",
      "config": "系统配置",
      "task": "任务管理",
      "log": "诊断日志"
    },
    roleLabelMap: {
      "admin": "系统管理员",
      "operator": "现场操作员",
      "engineer": "技术工程师"
    }
  },
  sidebar: {
    navigationMenu: "导航菜单",

    monitor: "可视化监控",
    teach: "示教器控制",
    config: "系统配置",
    task: "任务管理",
    log: "诊断日志",

    configParam: "参数配置",
    configModel: "模型管理",
    configTraining: "模型训练",
    configTemplate: "模板库",

    monitorVideo: "视频监控",
    monitorAlgorithm: "算法监控",

    systemNotice: "系统公告",
  },

  login: {
    app: {
      name: "IPRIS",
      subtitle: "机械臂无序抓取系统",
    },

    roles: {
      admin: {
        label: "系统管理员",
        subLabel: "系统治理与权限审计",
        short: "管理员",
        placeholder: "请输入账号",
      },
      operator: {
        label: "现场操作员",
        subLabel: "生产执行与实时监控",
        short: "操作员",
        placeholder: "请输入账号",
      },
      engineer: {
        label: "技术工程师",
        subLabel: "算法调试与技术维护",
        short: "工程师",
        placeholder: "请输入账号",
      },
    },

    form: {
      accountLabel: "{{role}}账号",
      passwordLabel: "授权凭证密钥",
      passwordPlaceholder: "请输入密码",
      submitAs: "以 {{role}} 身份授权",
      showPassword: "显示密码",
      hidePassword: "隐藏密码",
    },

    status: {
      backendConnected: "后端数据库已连接",
      searchingDatabase: "正在搜寻核心数据库...",
    },

    errors: {
      databaseUnavailable: "无法连接到数据库服务，请确保已启动 server.js",
      loginFailed: "登录验证失败",
      networkError: "网络连接异常，无法访问后端接口",
    },
  },

  notice: {
    header: {
      title: "系统公告",
      subtitle: "系统通知",
      count: "{{count}} 条公告",
      close: "关闭公告",
    },

    types: {
      security: "安全",
      urgent: "紧急",
      update: "更新",
      info: "提示",
      success: "维护",
    },

    hero: {
      important: "重要公告",
    },

    actions: {
      dismissForSession: "本次不再提醒",
      viewLater: "稍后查看",
      acknowledge: "我知道了",
    },

    time: {
      justNow: "刚刚",
      minutesAgo: "{{count}} 分钟前",
      hoursAgo: "{{count}} 小时前",
      daysAgo: "{{count}} 天前",
    },

    fallback: {
      publisher: "IPRIS Lab",
    },

    items: {
      securityGuideline: {
        title: "安全须知",
        content: "请勿将账号信息泄露给他人；操作机械臂前请确认周围环境安全，并佩戴必要的防护装备。",
      },
      emergencyStop: {
        title: "操作提醒：急停按钮",
        content: "紧急情况下可点击“急停”按钮立即停止机械臂所有运动；急停恢复后需重新初始化关节。",
      },
      systemVersion: {
        title: "系统版本 v1.0.0",
        content: "当前系统版本 v1.0.0，构建时间 2026-05-29。新增多项监控指标与诊断日志分类视图。",
      },
      maintenanceMode: {
        title: "维护模式",
        content: "维护模式下可跳过部分安全限制进行深度调试，仅限授权工程师角色使用并需二次确认。",
      },
      robotModel: {
        title: "设备型号",
        content: "本系统当前连接并控制的机械臂型号为：法奥 FR 协作机械臂。",
      },
      labAffiliation: {
        title: "实验室归属",
        content: "本系统隶属于济南大学 IPRIS 实验室，受相关知识产权保护，未经授权禁止外传或商用。",
      },
      techSupport: {
        title: "技术支持",
        content: "如有任何操作疑问、系统故障或技术合作需求，请联系实验室相关负责人。",
      },
    },
  },
  monitor: {
    actions: {
      pause: "暂停",
      resume: "继续",
      cancel: "取消",
      refresh: "刷新",
      close: "关闭",
      startAlgorithm: "启动算法模块",
      productionBlocked: "生产模式下禁止执行",
    },

    execution: {
      running: "执行中",
      paused: "已暂停",
      steps: {
        detect: "检测",
        select: "选择",
        segment: "分割",
        execute: "执行",
      },
    },

    tasks: {
      types: {
        grasp: "抓取任务",
        place: "堆叠任务",
        inspect: "扫描任务",
        loop: "循环任务",
      },
    },

    labels: {
      activeNode: "当前活跃节点",
    },

    emergency: {
      confirm: "确定要执行紧急停止吗？",
      triggered: "急停已触发",
      failed: "急停失败",
      requestFailed: "急停请求失败",
      stop: "紧急中止",
    },

    video: {
      title: "视频监控",
      subtitle: "实时画面预览",
    },

    camera: {
      select: "选择相机",
      global: "全局相机",
      local: "局部相机",
      notSelected: "未选择",
      selectCamera: "选择相机",
      detectedCount: "检测到 {{count}} 个",
      inUse: "被占用",
      noCamera: "未检测到相机",
    },

    config: {
      currentConfig: "系统当前配置",
      teachPendant: "示教器",
    },

    robot: {
      connecting: "连接中...",
      online: "在线",
      offline: "离线",
    },

    resultsPanel: {
      title: "算法执行模块结果",
      saved: "已保存",
      node: "节点",
      metrics: "指标",
      algorithmNode: "算法节点",
      beijingTime: "北京时间",
      endOfFlow: "流程结束",
    },

    history: {
      trace: "溯源记录",
      loadingTime: "正在加载时间...",
      noHistoryTime: "暂无历史时间",
      resetDefault: "恢复默认状态",
    },

    drawer: {
      title: "推理节点序列配置",
      subtitle: "算法执行模块",
      algorithmModule: "算法模块",
      sequenceConfig: "推理节点序列配置",
    },

    phases: {
      perception: "感知",
      planning: "规划",
      execution: "执行",
    },

    results: {
      pending: "等待",
      success: "成功",
      failed: "失败",
      mockFailed: "失败(模拟)",
    },

    processing: {
      syncing: "正在同步指令...",
      startingFullFlow: "正在启动全流程...",
      runningDetection: "正在执行目标检测...",
      preparingSelection: "正在准备目标选择...",
      preparingSegmentation: "正在准备目标分割...",
      preparingPose: "正在准备姿态估计...",
      detectingCandidates: "正在检测候选目标...",
      calculatingSelection: "正在计算目标选择...",
      runningSegmentation: "正在执行目标分割...",
      runningPose: "正在执行姿态估计...",
      runningManualSelection: "正在执行手动选择...",
      confirmingTarget: "正在确认目标...",
    },

    modes: {
      fullAuto: {
        title: "全流程自动",
        longTitle: "全流程自动推理模式",
        desc: "全流程自动化",
        longDesc: "启动全智能协同调度，自动化串联 12 个算法节点，完成从视觉感知到机械执行的全流程抓取任务。",
      },
      targetDetection: {
        title: "目标检测",
        desc: "提取图像中的特征物体。",
      },
      targetSelection: {
        title: "目标选择",
        desc: "锁定抓取目标。",
      },
      targetSegmentation: {
        title: "目标分割",
        desc: "像素级提取轮廓。",
      },
      poseEstimation: {
        title: "姿态估计",
        desc: "计算 6-DOF 位姿。",
      },
      ikSolver: {
        title: "求逆解",
        desc: "转换为关节角度。",
      },
      viewAlignment: {
        title: "视角对齐",
        desc: "调整末端执行器。",
      },
      viewMatching: {
        title: "视角匹配",
        desc: "校准视觉误差。",
      },
      pathPlanning: {
        title: "路径规划",
        desc: "生成无碰撞轨迹。",
      },
      graspPoint: {
        title: "抓取点选择",
        desc: "确定闭合受力点。",
      },
      poseTuning: {
        title: "位姿微调",
        desc: "反馈补偿。",
      },
      grasp: {
        title: "抓取",
        desc: "执行闭合动作。",
      },
      place: {
        title: "放置",
        desc: "物体码放。",
      },
    },

    metrics: {
      confidence: "置信度",
      duration: "耗时",
      model: "模型",
      detectionModel: "检测模型",
      segmentMethod: "分割方法",
      maskArea: "Mask面积",
      selectedTarget: "选中目标",
      manualSelected: "手动选中",
      selectionMode: "选择模式",
      similarity: "相似度",
      position: "位置",
      estimationMethod: "估计方法",
      template: "模板",
      indicator: "指标",
    },

    values: {
      autoSelection: "全自动选择",
      manualSelection: "手动选择",
      auto: "全自动",
      manual: "手动",
      unknown: "未知",
      noRunRecord: "暂无运行记录",
      electronicComponent: "电子元件",
      target: "目标",
    },

    models: {
      yolo26Desc: "轻量级实时检测模型",
      xnetDesc: "高精度检测模型",
    },

    selectionModes: {
      auto: {
        name: "全自动选择",
        desc: "算法自动选择最优目标（灰度重心离群原则）。",
      },
      manual: {
        name: "手动选择",
        desc: "检测完成后，由用户点击选择目标。",
      },
    },

    segmentMethods: {
      sam: {
        desc: "Segment Anything Model，高精度语义分割。",
      },
      grabCut: {
        desc: "OpenCV 传统分割算法，速度快。",
      },
      registration: {
        name: "点云配准分割",
        desc: "FPFH + RANSAC + GICP 点云模板分割。",
      },
    },

    poseMethods: {
      imageSimilarity: {
        name: "图像相似性姿态估计",
        desc: "目标分割后，基于分割 ROI 与模板 mask 的 NCC 相似度匹配，输出目标中心位置与角度。",
      },
    },

    manualSelection: {
      title: "手动选择目标",
      debugInfo: "调试信息",
      detectedClickTarget: "检测完成 · 请点击选择目标",
      clickBoxToSelect: "点击检测框选择目标",
      detectedTargets: "检测到的目标 ({{count}})",
    },
  },

};