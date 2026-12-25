// ArtPlayer + hls.js 播放器封装：自动播放 + 进度回调 + 播完回调 + 广告过滤 + 带标题画中画
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Artplayer from "artplayer";
import Hls from "hls.js";
import { createAdFilterLoader } from "../lib/adFilter";
import type { AdFilterNotice } from "../lib/adFilter";
import { PipOverlay } from "../lib/pipOverlay";
import AdFilterBubble from "./AdFilterBubble";
import type { AdFilterBubbleData } from "./AdFilterBubble";
import { useApp, usePlayback } from "../store";
import { DEFAULT_AD_FILTER } from "../types";
import type { AdFilterSettings } from "../types";

interface Props {
  url: string;
  poster?: string;
  startPos?: number;
  /** 画中画左上角显示的视频标题 */
  title?: string;
  /** 节流后的播放进度回调（秒） */
  onProgress?: (positionSec: number, durationSec: number) => void;
  /** 本集播放结束时回调（由上层衔接下一集或给出提示） */
  onEnded?: () => void;
}

const PIP_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="11" width="8" height="7" rx="1"/></svg>';

/** 广告过滤实时配置（每次加载播放列表时读取，切换开关即时生效） */
function currentAdConfig(): { enabled: boolean; settings: AdFilterSettings } {
  const s = useApp.getState().settings;
  return {
    enabled: s?.ad_filter_enabled ?? true,
    settings: { ...DEFAULT_AD_FILTER, ...(s?.ad_filter ?? {}) },
  };
}

function playM3u8(
  video: HTMLVideoElement,
  url: string,
  art: Artplayer,
  onAdNotice: (notice: AdFilterNotice) => void
) {
  if (Hls.isSupported()) {
    if ((art as unknown as { hls?: Hls }).hls) {
      (art as unknown as { hls?: Hls }).hls?.destroy();
    }
    const hls = new Hls({
      maxBufferLength: 30,
      loader: createAdFilterLoader(currentAdConfig, onAdNotice),
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    (art as unknown as { hls?: Hls }).hls = hls;
    art.on("destroy", () => hls.destroy());
  } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = url;
  } else {
    art.notice.show = "当前环境不支持 HLS 播放";
  }
}

export default function Player({
  url,
  poster,
  startPos,
  title,
  onProgress,
  onEnded,
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const lastReport = useRef(0);
  const endedRef = useRef(false);
  const lastAdNotice = useRef<{ time: number; text: string }>({ time: 0, text: "" });
  const [bubble, setBubble] = useState<AdFilterBubbleData | null>(null);
  const [bubbleHost, setBubbleHost] = useState<HTMLElement | null>(null);
  const closeBubble = useCallback(() => setBubble(null), []);
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const titleRef = useRef(title);
  titleRef.current = title;
  // 销毁时上报进度使用创建时的回调，避免切集后把旧集进度记到新集
  const initialProgressRef = useRef(onProgress);

  useEffect(() => {
    usePlayback.getState().update({ title: titleRef.current || "" });
  }, [title]);

  useEffect(() => {
    if (!boxRef.current || !url) return;
    initialProgressRef.current = onProgressRef.current;
    lastReport.current = 0;
    endedRef.current = false;
    const isHls = url.toLowerCase().includes(".m3u8");
    const enabled = currentAdConfig().enabled;
    const update = usePlayback.getState().update;
    let pipOverlay: PipOverlay | null = null;

    const art = new Artplayer({
      container: boxRef.current,
      url,
      poster,
      type: isHls ? "m3u8" : undefined,
      customType: isHls
        ? {
            m3u8: (video, u, instance) =>
              playM3u8(video, u, instance, (notice) => {
                // 仅在过滤成功且确实移除了广告片段时提示；过滤失败/误杀回退不会触发
                if (!notice.adsRemoved) return;
                const sec = Math.round(notice.adsDuration);
                const text = `已过滤 ${notice.adsRemoved} 个广告片段`;
                const detail = `约 ${sec} 秒 · ${notice.strategy || "规则匹配"}`;
                const key = `${text}|${detail}`;
                const now = Date.now();
                // 直播列表频繁刷新时，同一结果 8 秒内只提示一次
                if (lastAdNotice.current.text === key && now - lastAdNotice.current.time < 8000) {
                  return;
                }
                lastAdNotice.current = { time: now, text: key };
                setBubble({ id: now, text, detail });
              }),
          }
        : undefined,
      settings: [
        {
          html: "广告过滤",
          tooltip: enabled ? "已开启" : "已关闭",
          switch: enabled,
          mounted: (_panel, item) => {
            // 与全局设置保持同步（设置页修改后回到播放器时）
            item.switch = currentAdConfig().enabled;
            item.tooltip = item.switch ? "已开启" : "已关闭";
          },
          onSwitch: (item) => {
            const next = !item.switch;
            item.tooltip = next ? "已开启" : "已关闭";
            if (item.$tooltip) item.$tooltip.innerHTML = item.tooltip;
            void useApp.getState().patchSettings({ ad_filter_enabled: next });
            art.notice.show = next ? "广告过滤已开启" : "广告过滤已关闭";
            return next;
          },
        },
      ],
      autoplay: true,
      loop: false,
      autoSize: false,
      autoMini: false,
      setting: true,
      pip: false, // 使用带标题叠加的自定义画中画按钮，置于设置按钮右侧
      playbackRate: true,
      aspectRatio: true,
      flip: true,
      fullscreen: true,
      fullscreenWeb: true,
      miniProgressBar: true,
      mutex: true,
      lang: "zh-cn",
    } as ConstructorParameters<typeof Artplayer>[0]);

    // 气泡挂载到 Artplayer 根节点，普通播放与全屏下都能显示
    const host = document.createElement("div");
    host.className = "ad-filter-bubble-host";
    art.template.$player.appendChild(host);
    setBubbleHost(host);
    setBubble(null);

    pipOverlay = new PipOverlay(() => {
      update({ pipActive: false });
    });

    // 自定义画中画按钮：放在设置按钮右侧，与原生控制栏风格一致
    const togglePip = async () => {
      if (pipOverlay?.isActive) {
        await pipOverlay.stop();
        return;
      }
      const ok = await pipOverlay?.start(
        art.video,
        titleRef.current || "TVBox Desktop"
      );
      if (ok) {
        update({ pipActive: true });
        return;
      }
      // 环境不支持 canvas 画中画时退回 ArtPlayer 原生画中画
      art.pip = !art.pip;
    };

    art.controls.add({
      name: "pip-title",
      position: "right",
      html: PIP_ICON,
      tooltip: "画中画（含标题）",
      click: () => void togglePip(),
    });
    // ArtPlayer 挂载自定义按钮后，把它调整到「设置」按钮右侧
    const reposition = () => {
      const btn = art.template.$player.querySelector<HTMLElement>(
        ".art-control-pip-title"
      );
      if (!btn?.parentElement) return;
      const settingEl = btn.parentElement.querySelector(".art-control-setting");
      if (settingEl && settingEl.nextElementSibling !== btn) {
        settingEl.insertAdjacentElement("afterend", btn);
      }
      btn.setAttribute("aria-label", "开启画中画");
    };
    const retry = window.setInterval(reposition, 50);
    art.on("destroy", () => clearInterval(retry));
    window.setTimeout(() => clearInterval(retry), 1500);

    update({
      playing: false,
      pipActive: false,
      togglePlay: () => {
        if (art.video.paused) art.play().catch(() => undefined);
        else art.pause();
      },
    });

    art.on("ready", () => {
      if (startPos && startPos > 5) {
        art.currentTime = startPos;
        art.notice.show = `已从 ${Math.floor(startPos / 60)} 分钟处继续播放`;
      }
      art.play().catch(() => {
        // WebView/浏览器策略可能拦截带声音自动播放：静音兜底保证连续观看
        art.muted = true;
        art.play().catch(() => undefined);
        art.notice.show = "已静音自动播放，点击音量图标开启声音";
      });
    });

    art.on("video:play", () => update({ playing: true }));
    art.on("video:pause", () => update({ playing: false }));
    art.on("pip:enter", () => update({ pipActive: true }));
    art.on("pip:exit", () => update({ pipActive: false }));

    art.on("video:timeupdate", () => {
      const now = Date.now();
      if (now - lastReport.current > 8000) {
        lastReport.current = now;
        onProgressRef.current?.(art.currentTime, art.duration || 0);
      }
    });

    art.on("video:ended", () => {
      endedRef.current = true;
      update({ playing: false });
      onEndedRef.current?.();
    });

    return () => {
      // 销毁前上报一次最终进度（播完衔接下一集时不重复上报）
      try {
        if (!endedRef.current && art.duration > 0 && art.currentTime > 5) {
          initialProgressRef.current?.(art.currentTime, art.duration);
        }
        void pipOverlay?.stop();
        art.destroy(false);
      } catch {
        /* 忽略 */
      }
      update({
        playing: false,
        pipActive: false,
        togglePlay: null,
        title: "",
      });
      host.remove();
      setBubbleHost(null);
      setBubble(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  return (
    <>
      <div className="player-box" ref={boxRef} />
      {bubbleHost &&
        createPortal(
          <AdFilterBubble data={bubble} onClose={closeBubble} />,
          bubbleHost
        )}
    </>
  );
}
