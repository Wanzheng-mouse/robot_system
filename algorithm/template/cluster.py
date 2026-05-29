import os
import cv2
import math
import numpy as np
import shutil
from scipy import stats
from math import sin, cos, radians, ceil

# ==================== 工具函数 (已修复越界BUG) ====================
def calculate_centroid(image):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]
    y_indices = np.arange(h)
    x_indices = np.arange(w)
    X, Y = np.meshgrid(x_indices, y_indices)
    total_mass = np.sum(gray)
    if total_mass == 0: return w / 2, h / 2
    return np.sum(X * gray) / total_mass, np.sum(Y * gray) / total_mass
#不是纯色或者反光物体
# def getCurve(image):
#     # ====== BUG 修复：不再写死 299 / 300，使用图片真实宽高 ======
#     gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
#     h, w = gray.shape[:2]  # 真实高度、宽度
#     gray_G = cv2.GaussianBlur(gray, (3, 3), 0)
#     xc, yc = calculate_centroid(image)
#     pList = []
#     for theta in range(360):
#         rad = math.radians(theta)
#         pSum, r_max = 0, []
#         for r in range(1, min(w, h) // 2):  # 自动适配半径，不写死212
#             x, y = xc + r * math.cos(rad), yc - r * math.sin(rad)
#             # 关键修复：使用图片真实边界
#             if 0 <= x < w and 0 <= y < h:
#                 x1, y1 = int(x), int(y)
#                 x2 = min(math.ceil(x), w-1)  # 强制不越界
#                 y2 = min(math.ceil(y), h-1)  # 强制不越界
#
#                 p11 = gray_G[y1, x1]
#                 p12 = gray_G[y2, x1]
#                 p21 = gray_G[y1, x2]
#                 p22 = gray_G[y2, x2]
#
#                 if x1 == x2 and y1 != y2:
#                     pxy = (y2 - y) * p11 + (y - y1) * p12
#                 elif x1 != x2 and y1 == y2:
#                     pxy = (x2 - x) * p11 + (x - x1) * p21
#                 elif x1 != x2 and y1 != y2:
#                     pxy1 = (x2 - x) * p11 + (x - x1) * p21
#                     pxy2 = (x2 - x) * p12 + (x - x1) * p22
#                     pxy = (y2 - y) * pxy1 + (y - y1) * pxy2
#                 else:
#                     pxy = p11
#
#                 if pxy > 0:
#                     pSum += r * pxy
#                     r_max.append(r)
#         pList.append(pSum / sum(r_max) if r_max else 0)
#     return pList
#纯色
def getCurve(image):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    h_img, w_img = gray.shape  # 自适应获取图像高度、宽度

    # 自适应重心 / 中心
    obj_center = calculate_centroid(image)
    xc, yc = obj_center

    pList = []
    # 自适应最大半径：图像对角线一半（√(w²+h²)/2），覆盖整张图
    r_max = int(np.sqrt(w_img**2 + h_img**2) / 2)

    for theta in range(0, 360):
        pSum = 0
        rad = radians(theta)

        for r in range(1, r_max):  # 自适应半径
            y = yc - r * sin(rad)
            x = xc + r * cos(rad)

            # 自适应边界判断，不再写死 299
            if x < 0 or y < 0 or x >= w_img or y >= h_img:
                continue

            # 双线性插值
            y1 = int(y)
            y2 = ceil(y)
            x1 = int(x)
            x2 = ceil(x)

            # 防止越界（自适应必备）
            y1 = max(0, min(y1, h_img - 1))
            y2 = max(0, min(y2, h_img - 1))
            x1 = max(0, min(x1, w_img - 1))
            x2 = max(0, min(x2, w_img - 1))

            p11 = gray[y1, x1]
            p12 = gray[y2, x1]
            p21 = gray[y1, x2]
            p22 = gray[y2, x2]

            if x1 == x2 and y1 != y2:
                pxy = (y2 - y) * p11 + (y - y1) * p12
            elif x1 != x2 and y1 == y2:
                pxy = (x2 - x) * p11 + (x - x1) * p21
            elif x1 != x2 and y1 != y2:
                pxy1 = (x2 - x) * p11 + (x - x1) * p21
                pxy2 = (x2 - x) * p12 + (x - x1) * p22
                pxy = (y2 - y) * pxy1 + (y - y1) * pxy2
            else:
                pxy = p11

            if pxy > 0:
                if pSum < r:
                    pSum = r

        pList.append(pSum)
    return pList
def calMaxs(curve1, curve2):
    c2_double = curve2 + curve2
    max_val, best_angle = -1, 0
    for i in range(360):
        s = stats.pearsonr(curve1, c2_double[i:i+360])[0]
        if s > max_val: max_val, best_angle = s, i
    return max_val, best_angle

def expand_image_to_circle(image):
    h, w = image.shape[:2]
    radius = int(math.ceil(np.sqrt(h**2 + w**2) / 2))
    new_dim = 2 * radius
    new_img = np.zeros((new_dim, new_dim, 3), dtype=image.dtype)
    new_img[radius - h//2:radius + h//2, radius - w//2:radius - w//2 + w] = image
    return new_img, (radius, radius)

def square_300(image):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    _, thresh = cv2.threshold(gray, 20, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours: return np.zeros((300, 300, 3), dtype=np.uint8)
    x, y, w, h = cv2.boundingRect(max(contours, key=cv2.contourArea))
    side = max(w, h)
    cx, cy = x + w//2, y + h//2
    x1, y1 = max(0, cx - side//2), max(0, cy - side//2)
    x2, y2 = min(image.shape[1], cx + side//2), min(image.shape[0], cy + side//2)
    crop = image[y1:y2, x1:x2]
    out = np.zeros((300, 300, 3), dtype=np.uint8)
    out[(300-crop.shape[0])//2 : (300-crop.shape[0])//2 + crop.shape[0],
    (300-crop.shape[1])//2 : (300-crop.shape[1])//2 + crop.shape[1]] = crop
    return out

def similarity_image(center_img, test_img, angle):
    c1 = calculate_centroid(center_img)
    exp_img, center = expand_image_to_circle(test_img)
    M = cv2.getRotationMatrix2D(center, angle, 1)
    rot_img = cv2.warpAffine(exp_img, M, (exp_img.shape[1], exp_img.shape[0]))
    norm_img = square_300(rot_img)
    c2 = calculate_centroid(norm_img)

    g1, g2 = cv2.cvtColor(center_img, cv2.COLOR_BGR2GRAY), cv2.cvtColor(norm_img, cv2.COLOR_BGR2GRAY)
    ox, oy = int(c2[0] - c1[0]), int(c2[1] - c1[1])

    s1x, s1y = max(0, -ox), max(0, -oy)
    e1x, e1y = min(g1.shape[1], g1.shape[1] - ox), min(g1.shape[0], g1.shape[0] - oy)
    s2x, s2y = max(0, ox), max(0, oy)
    e2x, e2y = min(g2.shape[1], g2.shape[1] + ox), min(g2.shape[0], g2.shape[0] + oy)

    res = cv2.matchTemplate(g1[s1y:e1y, s1x:e1x], g2[s2y:e2y, s2x:e2x], cv2.TM_CCORR_NORMED)
    return cv2.minMaxLoc(res)[1]

# ==================== 聚类核心函数 ====================
def cluster_images(folder, t1, t2, t3, t4):
    center_dir = os.path.join(folder, "center")
    sim_dir = os.path.join(folder, "sim")
    os.makedirs(center_dir, exist_ok=True)
    os.makedirs(sim_dir, exist_ok=True)

    img_files = [f for f in os.listdir(folder) if f.lower().endswith(('.jpg', '.png', '.bmp', '.jpeg'))]
    waiting = [os.path.join(folder, f) for f in img_files]
    center_list = []
    round_idx = 1

    while waiting:
        print(f"\n--- 第 {round_idx} 轮聚类 (待处理: {len(waiting)}) ---")
        new_waiting = []

        cur_t1 = min(t1 + (round_idx - 1) * 0.01, 0.90)
        cur_t2 = max(t2 - (round_idx - 1) * 0.03, 0.60)
        cur_t3 = max(t3 - (round_idx - 1) * 0.03, 0.50)
        cur_t4 = min(t4 + (round_idx - 1) * 0.01, 0.85)

        for ip in waiting:
            img = cv2.imread(ip)
            if img is None: continue

            if not center_list:
                name = os.path.splitext(os.path.basename(ip))[0]
                dst = os.path.join(center_dir, os.path.basename(ip))
                shutil.copy(ip, dst)
                center_list.append(dst)
                os.makedirs(os.path.join(sim_dir, name), exist_ok=True)
                shutil.move(ip, os.path.join(sim_dir, name, os.path.basename(ip)))
                continue

            # 寻找最匹配类心
            best_curve_sim, best_angle, best_cp = -1, 0, None
            i_curve = getCurve(img)
            for cp in center_list:
                c_img = cv2.imread(cp)
                sim, ang = calMaxs(getCurve(c_img), i_curve)
                if sim > best_curve_sim:
                    best_curve_sim, best_angle, best_cp = sim, ang, cp

            c_name = os.path.splitext(os.path.basename(best_cp))[0]

            # 第10轮强制归类
            if round_idx >= 10:
                shutil.move(ip, os.path.join(sim_dir, c_name, os.path.basename(ip)))
                print(f"[强制归类] {os.path.basename(ip)} -> {c_name}")
                continue

            # 标准聚类逻辑
            if best_curve_sim < cur_t1:
                new_c_name = os.path.splitext(os.path.basename(ip))[0]
                dst = os.path.join(center_dir, os.path.basename(ip))
                shutil.copy(ip, dst)
                center_list.append(dst)
                os.makedirs(os.path.join(sim_dir, new_c_name), exist_ok=True)
                shutil.move(ip, os.path.join(sim_dir, new_c_name, os.path.basename(ip)))
                print(f"[新类心] {new_c_name}")

            elif best_curve_sim <= cur_t3:
                new_waiting.append(ip)

            else:
                gray_sim = similarity_image(cv2.imread(best_cp), img, best_angle)
                if gray_sim > cur_t2:
                    shutil.move(ip, os.path.join(sim_dir, c_name, os.path.basename(ip)))
                    print(f"[归类] {os.path.basename(ip)} -> {c_name}")
                elif gray_sim < cur_t4:
                    new_c_name = os.path.splitext(os.path.basename(ip))[0]
                    dst = os.path.join(center_dir, os.path.basename(ip))
                    shutil.copy(ip, dst)
                    center_list.append(dst)
                    os.makedirs(os.path.join(sim_dir, new_c_name), exist_ok=True)
                    shutil.move(ip, os.path.join(sim_dir, new_c_name, os.path.basename(ip)))
                    print(f"[新类心-精] {new_c_name}")
                else:
                    new_waiting.append(ip)

        waiting = new_waiting
        if round_idx >= 15: break
        round_idx += 1

    print("\n✅ 聚类任务圆满完成！")

if __name__ == "__main__":
    IMAGE_FOLDER = r"D:/Nice_me/my_lab_project/cluster/cluster_ver_hor/1_300"
    #t3为曲线相似性 t2为灰度相似性 t1粗类心 t4为精类心

    T1, T2, T3, T4 = 0.6, 0.95, 0.90, 0.60
    cluster_images(IMAGE_FOLDER, T1, T2, T3, T4)