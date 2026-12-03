/** 全局常量配置。修改这里的值即可调整后台定位频率与停留判定规则。 */

/** 后台定位任务名（iOS/Android 需一致，勿随意更改） */
export const LOCATION_TASK_NAME = 'couple-location-tracking';

/** 系统级地理围栏任务名（区域监测：被杀后唤醒 + 离开/回来提醒） */
export const GEOFENCE_TASK_NAME = 'couple-location-geofence';

/** 「移动探测圈」半径（米）：以本机当前位置设一个圈，走出即被系统唤醒上报并重新布置 */
export const MOVE_PROBE_RADIUS_METERS = 500;

/** App Group ID，iOS 小组件与 APP 共享数据用（需与 app.json 一致） */
export const APP_GROUP_ID = 'group.com.yourname.couplelocation';

/** Android 小组件 SharedPreferences 文件名 */
export const ANDROID_WIDGET_PREFS = 'couple_location_widget';

/** JS 与原生模块之间的共享存储 key */
export const WIDGET_SNAPSHOT_KEY = 'partner_snapshot';
export const SETTINGS_KEY = 'display_settings';

/** 后台定位时间间隔（毫秒）—— 默认 60 秒，平衡耗电与实时性 */
export const LOCATION_INTERVAL_MS = 60_000;

/** 前台定位时间间隔（毫秒） */
export const FOREGROUND_INTERVAL_MS = 15_000;

/**
 * v77 · 双阈值上报（借鉴 OwnTracks / LocationShare）：
 * 采集层照常跑（前台 15s / 后台 60s，保活不受影响），但写库层加双阈值判定：
 *   - 位移 ≥ REPORT_DISTANCE_METERS 米 → 立即写库（动得多报得勤，实时性）
 *   - 或 距上次成功写库 ≥ REPORT_MAX_INTERVAL_MS 毫秒 → 写库（静止兜底心跳，防止对方看到离线）
 * 二者是「或」关系，任一满足就上报，静止且未到上限时跳过写库以省电省流量。
 * 时间上限必须远小于 LIVE_THRESHOLD_MS（30 分钟），否则会被判定为离线。
 */
export const REPORT_DISTANCE_METERS = 100;
export const REPORT_MAX_INTERVAL_MS = 5 * 60_000;      // 后台静止兜底：5 分钟
export const REPORT_MAX_INTERVAL_FOREGROUND_MS = 30_000; // 前台静止兜底：30 秒
/** 电量自适应：低电量时放宽阈值更省电（位移×1.5、时间×2） */
export const LOW_BATTERY_THRESHOLD = 20;
export const LOW_BATTERY_DISTANCE_MULTIPLIER = 1.5;
export const LOW_BATTERY_INTERVAL_MULTIPLIER = 2;

/** 定位精度：High 耗电但准确，Balanced 较省电 */
export const LOCATION_ACCURACY = 100; // meters

/**
 * 「在线 / 位置可能已过期」判定阈值（毫秒）。
 * 对方最后一条位置距今超过这个时间才显示「位置可能已过期」。
 * 放宽到 30 分钟：后台定位慢刷 / iOS 侧载被系统冻结几十分钟都仍视为在线，
 * 避免频繁误报过期。改为 10 分钟时后台稍有延迟就误报。
 */
export const LIVE_THRESHOLD_MS = 30 * 60_000;

/** 判定为「停留」的半径（米）：位置在这个圈内视为停留 */
export const STAY_RADIUS_METERS = 80;

/** 判定为「停留」的最短时间（分钟）：待满这个时间才记录为停留 */
export const STAY_MIN_MINUTES = 5;

/** 停留点「仍在继续」的判定：超过这个时间没新位置，视为已离开 */
export const STAY_STALE_MINUTES = 3;

/** 通知栏刷新最小间隔（毫秒） */
export const NOTIFICATION_REFRESH_MS = 60_000;

/** 位置数据保留天数（可在 Supabase 手动调用 cleanup_old_locations） */
export const LOCATION_RETENTION_DAYS = 7;
