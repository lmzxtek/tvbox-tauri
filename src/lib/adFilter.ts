// 常驻 Hls.js loader：每次请求读取最新设置，切换开关即时生效
import Hls from "hls.js";
import type {
  HlsConfig,
  Loader,
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext,
} from "hls.js";
import type { AdFilterSettings } from "../types";
import { filterM3U8 } from "./m3u8AdFilter";
export { filterM3U8 } from "./m3u8AdFilter";
export type { AdFilterResult } from "./m3u8AdFilter";

export interface AdFilterNotice {
  adsRemoved: number;
  adsDuration: number;
  strategy: string;
}

/** 常驻 Hls.js loader：每次请求读取最新设置，因此播放器设置菜单切换开关即时生效 */
export function createAdFilterLoader(
  getConfig: () => { enabled: boolean; settings: AdFilterSettings },
  onResult?: (notice: AdFilterNotice) => void
): NonNullable<HlsConfig["loader"]> {
  const BaseLoader = Hls.DefaultConfig.loader as unknown as new (
    config: HlsConfig
  ) => Loader<LoaderContext>;
  return class AdFilterLoader extends BaseLoader {
    load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>
    ): void {
      const wrapped: LoaderCallbacks<LoaderContext> = {
        ...callbacks,
        onSuccess: (response, stats, ctx, networkDetails) => {
          const { enabled, settings } = getConfig();
          const isPlaylist = ["manifest", "level", "audioTrack", "subtitleTrack"].includes(
            (ctx?.type as string) ?? ""
          );
          if (
            enabled &&
            isPlaylist &&
            typeof response?.data === "string" &&
            response.data.includes("#EXTM3U")
          ) {
            const result = filterM3U8(response.data, settings);
            if (result.changed) {
              response.data = result.filtered;
              onResult?.({
                adsRemoved: result.adsRemoved,
                adsDuration: result.adsDuration,
                strategy: result.strategy,
              });
            }
          }
          callbacks.onSuccess(response, stats, ctx, networkDetails);
        },
      };
      super.load(context, config, wrapped);
    }
  } as unknown as NonNullable<HlsConfig["loader"]>;
}
