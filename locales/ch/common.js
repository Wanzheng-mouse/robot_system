import { title } from "framer-motion/client";

export const common = {
    app: {
        name: "IPRIS",
        subtitle: "机械臂抓取系统",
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
        title: "算法执行模块",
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