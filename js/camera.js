(function (root) {
  // Sensor dimensions in mm, focal length in mm, image size in px, 35mm-equivalent focal in note.
  // drone/payload enum values follow DJI Cloud API "Enumeration Values of Aircraft, RC and Dock":
  //   drone: 60 M300 RTK, 89 M350 RTK, 67 M30/M30T (sub 0/1), 77 M3E/M3T/M3M (sub 0/1/2), 91 M3D/M3TD (sub 0/1),
  //          99 M4E/M4T (sub 0/1), 100 M4D/M4TD (sub 0/1), 103 M400
  //   payload: 42 H20, 43 H20T, 50 P1 (sub 0/1/2 = 24/35/50mm lens), 52 M30, 53 M30T, 66 M3E, 67 M3T, 68 M3M,
  //            80 M3D, 81 M3TD, 82 H30, 83 H30T, 88 M4E, 89 M4T, 65534 PSDK
  // Consumer DJI Fly models (Mavic 4 Pro / Mini / Air / Mavic 3 Pro) have no published Cloud API enum:
  // droneEnum/payloadEnum stay empty and the KMZ export omits droneInfo/payloadInfo.
  const G_CONSUMER = 'DJI 消费级 · DJI Fly';
  const G_INDUSTRY = 'DJI 行业机型（Pilot 2 · 上云 API）';
  const G_M4P = 'DJI Mavic 4 Pro（消费级 · DJI Fly）';
  const G_OTHER = '第三方负载 / 自定义';
  const FLY_NOTE = '消费级 DJI Fly 机型：单条航线 ≤200 航点，导出的 KMZ 不写入 droneInfo/payloadInfo（上云 API 无该机型枚举）';

  const CAMERA_PRESETS = [
    // ---------------------------------------------------------------- Mavic 4 Pro
    {
      id: 'm4p-wide', group: G_M4P, model: 'Mavic 4 Pro', djiFly: true,
      name: '大疆 Mavic 4 Pro 哈苏主摄 (4/3 CMOS · 1亿像素 · 28mm 等效)', short: 'M4P 哈苏主摄',
      sensorW: 17.3, sensorH: 11.5, focal: 14.0, imgW: 12288, imgH: 8192,
      lensIndex: 'wide', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'wide',
      enduranceMin: 51, photoMB: 20, lensCount: 1,
      note: 'Mavic 4 Pro 主摄（4/3 CMOS 100MP · 28mm 等效）。DJI Fly 不支持 KML/KMZ 直接导入；单条 ≤200 航点；导出的 KMZ 不写入 droneInfo/payloadInfo，超 200 航点自动拆分。',
    },
    {
      id: 'm4p-medium', group: G_M4P, model: 'Mavic 4 Pro', djiFly: true,
      name: '大疆 Mavic 4 Pro 中长焦 (1/1.3" CMOS · 4800万 · 70mm 等效)', short: 'M4P 中长焦',
      sensorW: 9.6, sensorH: 7.2, focal: 18.7, imgW: 8064, imgH: 6048,
      lensIndex: 'zoom', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'zoom',
      enduranceMin: 51, photoMB: 12, lensCount: 1,
      note: 'Mavic 4 Pro 70mm 中长焦（1/1.3" 48MP）。' + FLY_NOTE,
    },
    {
      id: 'm4p-tele', group: G_M4P, model: 'Mavic 4 Pro', djiFly: true,
      name: '大疆 Mavic 4 Pro 长焦 (1/1.5" CMOS · 5000万 · 168mm 等效)', short: 'M4P 长焦',
      sensorW: 8.53, sensorH: 6.4, focal: 39.8, imgW: 8192, imgH: 6144,
      lensIndex: 'zoom', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'zoom',
      enduranceMin: 51, photoMB: 12, lensCount: 1,
      note: 'Mavic 4 Pro 168mm 长焦（1/1.5" 50MP）。' + FLY_NOTE,
    },
    // ---------------------------------------------------------------- Consumer DJI Fly
    {
      id: 'mini5pro-wide', group: G_CONSUMER, model: 'Mini 5 Pro', djiFly: true,
      name: '大疆 Mini 5 Pro 广角 (1" CMOS · 5000万 · 24mm 等效)', short: 'Mini5Pro 广角',
      sensorW: 13.2, sensorH: 8.8, focal: 8.8, imgW: 8192, imgH: 6144,
      lensIndex: 'wide', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'wide',
      enduranceMin: 52, photoMB: 12, lensCount: 1,
      note: 'Mini 5 Pro 1 英寸 50MP 主摄（24mm 等效，仅主摄用于测绘计算）。' + FLY_NOTE,
    },
    {
      id: 'mini4pro-wide', group: G_CONSUMER, model: 'Mini 4 Pro', djiFly: true,
      name: '大疆 Mini 4 Pro 广角 (1/1.3" CMOS · 4800万 · 24mm 等效)', short: 'Mini4Pro 广角',
      sensorW: 9.6, sensorH: 7.2, focal: 6.4, imgW: 8064, imgH: 6048,
      lensIndex: 'wide', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'wide',
      enduranceMin: 34, photoMB: 12, lensCount: 1,
      note: 'Mini 4 Pro 广角（1/1.3" 48MP · 24mm 等效）；长续航电池可按实际续航修改。' + FLY_NOTE,
    },
    {
      id: 'air3s-wide', group: G_CONSUMER, model: 'Air 3S', djiFly: true,
      name: '大疆 Air 3S 广角 (1" CMOS · 5000万 · 24mm 等效)', short: 'Air3S 广角',
      sensorW: 13.2, sensorH: 8.8, focal: 8.8, imgW: 8192, imgH: 6144,
      lensIndex: 'wide', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'wide',
      enduranceMin: 45, photoMB: 12, lensCount: 1,
      note: 'Air 3S 1 英寸 50MP 广角（24mm 等效）。' + FLY_NOTE,
    },
    {
      id: 'air3s-medium', group: G_CONSUMER, model: 'Air 3S', djiFly: true,
      name: '大疆 Air 3S 中长焦 (1/1.3" CMOS · 4800万 · 70mm 等效)', short: 'Air3S 中长焦',
      sensorW: 9.6, sensorH: 7.2, focal: 18.7, imgW: 8064, imgH: 6048,
      lensIndex: 'zoom', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'zoom',
      enduranceMin: 45, photoMB: 12, lensCount: 1,
      note: 'Air 3S 70mm 中长焦（1/1.3" 48MP）。' + FLY_NOTE,
    },
    {
      id: 'air3-wide', group: G_CONSUMER, model: 'Air 3', djiFly: true,
      name: '大疆 Air 3 广角 (1/1.3" CMOS · 4800万 · 24mm 等效)', short: 'Air3 广角',
      sensorW: 9.6, sensorH: 7.2, focal: 6.4, imgW: 8064, imgH: 6048,
      lensIndex: 'wide', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'wide',
      enduranceMin: 46, photoMB: 12, lensCount: 1,
      note: 'Air 3 广角（1/1.3" 48MP · 24mm 等效）。' + FLY_NOTE,
    },
    {
      id: 'air3-medium', group: G_CONSUMER, model: 'Air 3', djiFly: true,
      name: '大疆 Air 3 中长焦 (1/1.3" CMOS · 4800万 · 70mm 等效)', short: 'Air3 中长焦',
      sensorW: 9.6, sensorH: 7.2, focal: 18.7, imgW: 8064, imgH: 6048,
      lensIndex: 'zoom', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'zoom',
      enduranceMin: 46, photoMB: 12, lensCount: 1,
      note: 'Air 3 70mm 中长焦（1/1.3" 48MP）。' + FLY_NOTE,
    },
    {
      id: 'mavic3pro-wide', group: G_CONSUMER, model: 'Mavic 3 Pro', djiFly: true,
      name: '大疆 Mavic 3 Pro 哈苏主摄 (4/3 CMOS · 2000万 · 24mm 等效)', short: 'M3Pro 主摄',
      sensorW: 17.3, sensorH: 13.0, focal: 12.29, imgW: 5280, imgH: 3956,
      lensIndex: 'wide', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'wide',
      enduranceMin: 43, photoMB: 15, lensCount: 1,
      note: 'Mavic 3 Pro / Mavic 3 Classic 主摄（4/3 CMOS 20MP · 24mm 等效，与 Mavic 3E 广角同规格）。' + FLY_NOTE,
    },
    {
      id: 'mavic3pro-medium', group: G_CONSUMER, model: 'Mavic 3 Pro', djiFly: true,
      name: '大疆 Mavic 3 Pro 中长焦 (1/2" CMOS · 1200万 · 70mm 等效)', short: 'M3Pro 中长焦',
      sensorW: 6.4, sensorH: 4.8, focal: 12.4, imgW: 4000, imgH: 3000,
      lensIndex: 'zoom', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'zoom',
      enduranceMin: 43, photoMB: 8, lensCount: 1,
      note: 'Mavic 3 Pro 70mm 中长焦（1/2" 12MP）。' + FLY_NOTE,
    },
    {
      id: 'mavic3pro-tele', group: G_CONSUMER, model: 'Mavic 3 Pro', djiFly: true,
      name: '大疆 Mavic 3 Pro 长焦 (1/2" CMOS · 1200万 · 166mm 等效)', short: 'M3Pro 长焦',
      sensorW: 6.4, sensorH: 4.8, focal: 29.5, imgW: 4000, imgH: 3000,
      lensIndex: 'zoom', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '', payloadLensIndex: 'zoom',
      enduranceMin: 43, photoMB: 8, lensCount: 1,
      note: 'Mavic 3 Pro 166mm 长焦（1/2" 12MP）。' + FLY_NOTE,
    },
    // ---------------------------------------------------------------- Industry (Pilot 2 / Cloud API)
    {
      id: 'm3e-wide', group: G_INDUSTRY, model: 'Mavic 3E', djiFly: false,
      name: '大疆 Mavic 3E 广角 (4/3 CMOS, 20MP · 24mm)', short: 'M3E 广角',
      sensorW: 17.3, sensorH: 13.0, focal: 12.29, imgW: 5280, imgH: 3956,
      lensIndex: 'wide', droneEnum: 77, droneSub: 0, payloadEnum: 66, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 45, photoMB: 15, lensCount: 1,
      note: 'M3E 广角 4/3 CMOS 20MP（24mm 等效）。上云 API：drone 77/0，payload 66。适合正射与单镜头倾斜航线',
    },
    {
      id: 'm3e-tele', group: G_INDUSTRY, model: 'Mavic 3E', djiFly: false,
      name: '大疆 Mavic 3E 长焦 (1/2" CMOS, 12MP · 162mm)', short: 'M3E 长焦',
      sensorW: 6.4, sensorH: 4.8, focal: 28.8, imgW: 4000, imgH: 3000,
      lensIndex: 'zoom', droneEnum: 77, droneSub: 0, payloadEnum: 66, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 45, photoMB: 8, lensCount: 1,
      note: 'M3E 长焦 1/2" 12MP（162mm 等效，实际焦距 28.8mm）。上云 API：drone 77/0，payload 66',
    },
    {
      id: 'm3t-wide', group: G_INDUSTRY, model: 'Mavic 3T', djiFly: false,
      name: '大疆 Mavic 3T 广角 (4/3 CMOS, 20MP · 24mm)', short: 'M3T 广角',
      sensorW: 17.3, sensorH: 13.0, focal: 12.29, imgW: 5280, imgH: 3956,
      lensIndex: 'wide', droneEnum: 77, droneSub: 1, payloadEnum: 67, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 45, photoMB: 15, lensCount: 1,
      note: 'M3T 广角（与 M3E 广角同规格）。上云 API：drone 77/1，payload 67',
    },
    {
      id: 'm3t-tele', group: G_INDUSTRY, model: 'Mavic 3T', djiFly: false,
      name: '大疆 Mavic 3T 长焦 (1/2" CMOS, 12MP · 162mm)', short: 'M3T 长焦',
      sensorW: 6.4, sensorH: 4.8, focal: 28.8, imgW: 4000, imgH: 3000,
      lensIndex: 'zoom', droneEnum: 77, droneSub: 1, payloadEnum: 67, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 45, photoMB: 8, lensCount: 1,
      note: 'M3T 长焦 1/2" 12MP（162mm 等效）。上云 API：drone 77/1，payload 67',
    },
    {
      id: 'm3m-wide', group: G_INDUSTRY, model: 'Mavic 3M', djiFly: false,
      name: '大疆 Mavic 3M 广角 RGB (4/3 CMOS, 20MP · 24mm)', short: 'M3M 广角',
      sensorW: 17.3, sensorH: 13.0, focal: 12.29, imgW: 5280, imgH: 3956,
      lensIndex: 'wide', droneEnum: 77, droneSub: 2, payloadEnum: 68, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 43, photoMB: 15, lensCount: 1,
      note: 'M3M 可见光广角（另有多光谱镜头，仅按 RGB 计算）。上云 API：drone 77/2，payload 68',
    },
    {
      id: 'm30-wide', group: G_INDUSTRY, model: 'Matrice 30', djiFly: false,
      name: '大疆 Matrice 30 广角 (1/2" CMOS, 12MP · 24mm)', short: 'M30 广角',
      sensorW: 6.4, sensorH: 4.8, focal: 4.5, imgW: 4000, imgH: 3000,
      lensIndex: 'wide', droneEnum: 67, droneSub: 0, payloadEnum: 52, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 41, photoMB: 8, lensCount: 1,
      note: 'M30 广角 1/2" 12MP。上云 API：drone 67/0，payload 52',
    },
    {
      id: 'm30t-wide', group: G_INDUSTRY, model: 'Matrice 30T', djiFly: false,
      name: '大疆 Matrice 30T 广角 (1/2" CMOS, 12MP · 24mm)', short: 'M30T 广角',
      sensorW: 6.4, sensorH: 4.8, focal: 4.5, imgW: 4000, imgH: 3000,
      lensIndex: 'wide', droneEnum: 67, droneSub: 1, payloadEnum: 53, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 41, photoMB: 8, lensCount: 1,
      note: 'M30T 广角（与 M30 同规格）。上云 API：drone 67/1，payload 53',
    },
    {
      id: 'm4e-wide', group: G_INDUSTRY, model: 'Matrice 4E', djiFly: false,
      name: '大疆 Matrice 4E 广角 (4/3 CMOS, 20MP · 24mm)', short: 'M4E 广角',
      sensorW: 17.3, sensorH: 13.0, focal: 12.29, imgW: 5280, imgH: 3956,
      lensIndex: 'wide', droneEnum: 99, droneSub: 0, payloadEnum: 88, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 49, photoMB: 15, lensCount: 1,
      note: 'Matrice 4E 广角 4/3 CMOS 20MP（24mm 等效，机械快门）。上云 API：drone 99/0，payload 88',
    },
    {
      id: 'm4e-medium', group: G_INDUSTRY, model: 'Matrice 4E', djiFly: false,
      name: '大疆 Matrice 4E 中长焦 (1/1.3" CMOS, 4800万 · 70mm)', short: 'M4E 中长焦',
      sensorW: 9.6, sensorH: 7.2, focal: 18.7, imgW: 8064, imgH: 6048,
      lensIndex: 'zoom', droneEnum: 99, droneSub: 0, payloadEnum: 88, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 49, photoMB: 12, lensCount: 1,
      note: 'Matrice 4E 中长焦 1/1.3" 48MP（70mm 等效）。上云 API：drone 99/0，payload 88',
    },
    {
      id: 'm4e-tele', group: G_INDUSTRY, model: 'Matrice 4E', djiFly: false,
      name: '大疆 Matrice 4E 长焦 (1/1.5" CMOS, 4800万 · 168mm)', short: 'M4E 长焦',
      sensorW: 8.53, sensorH: 6.4, focal: 39.8, imgW: 8192, imgH: 6144,
      lensIndex: 'zoom', droneEnum: 99, droneSub: 0, payloadEnum: 88, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 49, photoMB: 12, lensCount: 1,
      note: 'Matrice 4E 长焦 1/1.5" 48MP（168mm 等效）。上云 API：drone 99/0，payload 88',
    },
    {
      id: 'm4t-wide', group: G_INDUSTRY, model: 'Matrice 4T', djiFly: false,
      name: '大疆 Matrice 4T 广角 (1/1.3" CMOS, 4800万 · 24mm)', short: 'M4T 广角',
      sensorW: 9.6, sensorH: 7.2, focal: 6.4, imgW: 8064, imgH: 6048,
      lensIndex: 'wide', droneEnum: 99, droneSub: 1, payloadEnum: 89, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 45, photoMB: 12, lensCount: 1,
      note: 'Matrice 4T 广角 1/1.3" 48MP（24mm 等效）。上云 API：drone 99/1，payload 89',
    },
    {
      id: 'm4t-medium', group: G_INDUSTRY, model: 'Matrice 4T', djiFly: false,
      name: '大疆 Matrice 4T 中长焦 (1/1.3" CMOS, 4800万 · 70mm)', short: 'M4T 中长焦',
      sensorW: 9.6, sensorH: 7.2, focal: 18.7, imgW: 8064, imgH: 6048,
      lensIndex: 'zoom', droneEnum: 99, droneSub: 1, payloadEnum: 89, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 45, photoMB: 12, lensCount: 1,
      note: 'Matrice 4T 中长焦 1/1.3" 48MP（70mm 等效）。上云 API：drone 99/1，payload 89',
    },
    {
      id: 'm4t-tele', group: G_INDUSTRY, model: 'Matrice 4T', djiFly: false,
      name: '大疆 Matrice 4T 长焦 (1/1.5" CMOS, 4800万 · 168mm)', short: 'M4T 长焦',
      sensorW: 8.53, sensorH: 6.4, focal: 39.8, imgW: 8192, imgH: 6144,
      lensIndex: 'zoom', droneEnum: 99, droneSub: 1, payloadEnum: 89, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 45, photoMB: 12, lensCount: 1,
      note: 'Matrice 4T 长焦 1/1.5" 48MP（168mm 等效）。上云 API：drone 99/1，payload 89',
    },
    {
      id: 'm3d-wide', group: G_INDUSTRY, model: 'Matrice 3D', djiFly: false,
      name: '大疆 Matrice 3D 广角 (4/3 CMOS, 20MP · 24mm)', short: 'M3D 广角',
      sensorW: 17.3, sensorH: 13.0, focal: 12.29, imgW: 5280, imgH: 3956,
      lensIndex: 'wide', droneEnum: 91, droneSub: 0, payloadEnum: 80, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 50, photoMB: 15, lensCount: 1,
      note: 'Matrice 3D 广角 4/3 CMOS 20MP（24mm 等效，机械快门，机场 2 配机）。上云 API：drone 91/0，payload 80',
    },
    {
      id: 'm3d-tele', group: G_INDUSTRY, model: 'Matrice 3D', djiFly: false,
      name: '大疆 Matrice 3D 长焦 (1/2" CMOS, 1200万 · 162mm)', short: 'M3D 长焦',
      sensorW: 6.4, sensorH: 4.8, focal: 28.8, imgW: 4000, imgH: 3000,
      lensIndex: 'zoom', droneEnum: 91, droneSub: 0, payloadEnum: 80, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 50, photoMB: 8, lensCount: 1,
      note: 'Matrice 3D 长焦 1/2" 12MP（162mm 等效）。上云 API：drone 91/0，payload 80',
    },
    {
      id: 'm3td-wide', group: G_INDUSTRY, model: 'Matrice 3TD', djiFly: false,
      name: '大疆 Matrice 3TD 广角 (1/1.32" CMOS, 4800万 · 24mm)', short: 'M3TD 广角',
      sensorW: 9.6, sensorH: 7.2, focal: 6.4, imgW: 8064, imgH: 6048,
      lensIndex: 'wide', droneEnum: 91, droneSub: 1, payloadEnum: 81, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 50, photoMB: 12, lensCount: 1,
      note: 'Matrice 3TD 广角 1/1.32" 48MP（24mm 等效）。上云 API：drone 91/1，payload 81',
    },
    {
      id: 'm3td-tele', group: G_INDUSTRY, model: 'Matrice 3TD', djiFly: false,
      name: '大疆 Matrice 3TD 长焦 (1/2" CMOS, 1200万 · 162mm)', short: 'M3TD 长焦',
      sensorW: 6.4, sensorH: 4.8, focal: 28.8, imgW: 4000, imgH: 3000,
      lensIndex: 'zoom', droneEnum: 91, droneSub: 1, payloadEnum: 81, payloadSub: 0, payloadLensIndex: 'zoom',
      enduranceMin: 50, photoMB: 8, lensCount: 1,
      note: 'Matrice 3TD 长焦 1/2" 12MP（162mm 等效）。上云 API：drone 91/1，payload 81',
    },
    {
      id: 'm350-p1-35', group: G_INDUSTRY, model: 'Matrice 350 RTK + P1', djiFly: false,
      name: '大疆 M350 RTK + 禅思 P1 (全画幅 4500万 · DL 35mm)', short: 'M350+P1 35mm',
      sensorW: 35.9, sensorH: 24.0, focal: 35, imgW: 8192, imgH: 5460,
      lensIndex: 'wide', droneEnum: 89, droneSub: 0, payloadEnum: 50, payloadSub: 1, payloadLensIndex: 'wide',
      enduranceMin: 55, photoMB: 25, lensCount: 1,
      note: 'M350 RTK + 禅思 P1 全画幅 4500万（8192×5460）+ DL 35mm 镜头。上云 API：drone 89/0，payload 50/1（P1：0=24mm、1=35mm、2=50mm，按实际镜头修改 payloadSubEnumValue 并相应调整焦距/传感器）',
    },
    {
      id: 'm300-p1-35', group: G_INDUSTRY, model: 'Matrice 300 RTK + P1', djiFly: false,
      name: '大疆 M300 RTK + 禅思 P1 (全画幅 4500万 · DL 35mm)', short: 'M300+P1 35mm',
      sensorW: 35.9, sensorH: 24.0, focal: 35, imgW: 8192, imgH: 5460,
      lensIndex: 'wide', droneEnum: 60, droneSub: 0, payloadEnum: 50, payloadSub: 1, payloadLensIndex: 'wide',
      enduranceMin: 55, photoMB: 25, lensCount: 1,
      note: 'M300 RTK + 禅思 P1 全画幅 4500万 + DL 35mm 镜头。上云 API：drone 60/0，payload 50/1（P1 镜头子类型 0=24mm、1=35mm、2=50mm）',
    },
    // ---------------------------------------------------------------- Other
    {
      id: 'five-lens', group: G_OTHER, model: '五镜头倾斜相机', djiFly: false,
      name: '五镜头倾斜相机（通用 5×1" 约25MP/镜头）', short: '五镜头倾斜',
      sensorW: 13.2, sensorH: 8.8, focal: 15, imgW: 5472, imgH: 3648,
      lensIndex: 'wide', droneEnum: 60, droneSub: 0, payloadEnum: 65534, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 35, photoMB: 12, lensCount: 5,
      note: '一次拍照 5 个镜头各出 1 张（1 下视 + 4 倾斜），请按实际相机修改传感器参数与负载枚举（PSDK 负载为 65534）',
    },
    {
      id: 'custom', group: G_OTHER, model: '自定义', djiFly: false,
      name: '自定义相机', short: '自定义',
      sensorW: 13.2, sensorH: 8.8, focal: 8.8, imgW: 5472, imgH: 3648,
      lensIndex: 'wide', droneEnum: 77, droneSub: 0, payloadEnum: 66, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 45, photoMB: 15, lensCount: 1,
      note: '传感器/焦距/像素在下方自定义相机参数中填写；WPML 枚举值也可在“高级”中修改',
    },
  ];

  function getPreset(id) {
    return CAMERA_PRESETS.find((c) => c.id === id) || CAMERA_PRESETS[0];
  }

  function getCamera(settings) {
    const s = settings || {};
    const preset = getPreset(s.cameraId);
    if (preset.id === 'custom') {
      const c = s.customCamera || {};
      const num = (v, d) => (isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
      return Object.assign({}, preset, {
        sensorW: num(c.sensorW, preset.sensorW),
        sensorH: num(c.sensorH, preset.sensorH),
        focal: num(c.focal, preset.focal),
        imgW: num(c.imgW, preset.imgW),
        imgH: num(c.imgH, preset.imgH),
        photoMB: num(c.photoMB, preset.photoMB),
        lensCount: num(c.lensCount, 1),
        name: '自定义相机',
      });
    }
    return preset;
  }

  // Ground sample distance in cm/px for camera altitude `altM` (m above ground, nadir)
  function gsdCm(altM, cam) {
    return (altM * cam.sensorW / cam.focal / cam.imgW) * 100;
  }

  function heightForGsd(gsdValue, cam) {
    return (gsdValue / 100) * cam.focal * cam.imgW / cam.sensorW;
  }

  // Nadir ground footprint; across = perpendicular to flight direction, along = along flight direction
  function footprint(altM, cam) {
    return {
      across: (altM * cam.sensorW) / cam.focal,
      along: (altM * cam.sensorH) / cam.focal,
    };
  }

  const api = { CAMERA_PRESETS, getPreset, getCamera, gsdCm, heightForGsd, footprint };
  root.RouteKit = root.RouteKit || {};
  Object.assign(root.RouteKit, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
