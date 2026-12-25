// 桌面歌词的大小。窗口宽度跟着字号走，主程序和歌词窗口都要算，所以放在一起。
export const DESK = { min: 18, max: 60 }
export const deskWidth = (size: number, screen: number) => Math.round(Math.min(screen * 0.9, Math.max(620, size * 33)))
