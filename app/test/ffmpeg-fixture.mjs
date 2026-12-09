// 测试用 ffmpeg 位置：优先读环境变量 CONEST_FFMPEG，否则用 PATH 里的 ffmpeg。
// 找不到时依赖 ffmpeg 的用例跳过，而不是在别的机器上直接失败。
import {spawnSync} from 'node:child_process';

export const ffmpeg = process.env.CONEST_FFMPEG || 'ffmpeg';

const probe = spawnSync(ffmpeg, ['-hide_banner', '-version'], {windowsHide: true, encoding: 'utf8'});
export const ffmpegSkip = probe.status === 0 ? false : `未找到 ffmpeg（${ffmpeg}），可设置 CONEST_FFMPEG 指向 ffmpeg 可执行文件`;
