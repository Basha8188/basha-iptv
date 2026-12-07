import type { ChannelItem, EpgProgram, PlaylistSource } from '../types/iptv';
import { normalizeSearchText } from '../db/database';

export const DEMO_PLAYLIST_ID = 'demo_basha_fta';

/**
 * Built-in legal public HLS streams & open-license showcase movies
 * so Basha IPTV works immediately on first launch for testing Live TV,
 * Multi-View (4x split screen), VOD, EPG, PiP, and Casting.
 */
export function buildDemoBundle(): {
  playlist: PlaylistSource;
  channels: ChannelItem[];
  epg: EpgProgram[];
} {
  const rawChannels: Array<Omit<ChannelItem, 'playlistId' | 'normalizedName'>> = [
    {
      id: 'demo_live_1',
      kind: 'live',
      name: 'Basha Sports 4K UHD',
      group: 'Sports | رياضة',
      tvgId: 'basha.sports.4k',
      logo: 'https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=120&h=120&fit=crop',
      url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      channelNumber: 1,
      catchupDays: 3,
    },
    {
      id: 'demo_live_2',
      kind: 'live',
      name: 'Basha Cinema Action HD',
      group: 'Entertainment | ترفيه',
      tvgId: 'basha.cinema.hd',
      logo: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=120&h=120&fit=crop',
      url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
      channelNumber: 2,
      catchupDays: 7,
    },
    {
      id: 'demo_live_3',
      kind: 'live',
      name: 'Al Jazeera Live (FTA)',
      group: 'Arabic News | أخبار عربية',
      tvgId: 'aljazeera.ar',
      logo: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=120&h=120&fit=crop',
      url: 'https://live-hls-web-aja.getaj.net/AJA/index.m3u8',
      channelNumber: 3,
    },
    {
      id: 'demo_live_4',
      kind: 'live',
      name: 'Al Jazeera Documentary (FTA)',
      group: 'Documentary | وثائقيات',
      tvgId: 'aljazeera.doc',
      logo: 'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?w=120&h=120&fit=crop',
      url: 'https://live-hls-web-ajd.getaj.net/AJD/index.m3u8',
      channelNumber: 4,
    },
    {
      id: 'demo_live_5',
      kind: 'live',
      name: 'France 24 Arabic (FTA)',
      group: 'Arabic News | أخبار عربية',
      tvgId: 'france24.ar',
      logo: 'https://images.unsplash.com/photo-1526470608268-f674ce90ebd4?w=120&h=120&fit=crop',
      url: 'https://live.france24.com/hls/live/2037222-b/F24_AR_HI_HLS/master_5000.m3u8',
      channelNumber: 5,
    },
    {
      id: 'demo_live_6',
      kind: 'live',
      name: 'Basha Kids Animation',
      group: 'Kids | أطفال',
      tvgId: 'basha.kids',
      logo: 'https://images.unsplash.com/photo-1513542789411-b6a5d4f31634?w=120&h=120&fit=crop',
      url: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8',
      channelNumber: 6,
    },
    {
      id: 'demo_movie_1',
      kind: 'movie',
      name: 'Tears of Steel (4K Sci-Fi)',
      group: 'Sci-Fi & Action',
      logo: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=400&h=600&fit=crop',
      backdrop: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=1200&h=600&fit=crop',
      url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
      rating: '8.7',
      year: '2025',
      plot: 'في مستقبل قريب في أمستردام، يحاول فريق من العلماء والمحاربين إنقاذ العالم من روبوتات خارقة في تجربة بصرية سينمائية مذهلة.',
    },
    {
      id: 'demo_movie_2',
      kind: 'movie',
      name: 'Sintel — The Dragon Quest',
      group: 'Animation & Fantasy',
      logo: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=400&h=600&fit=crop',
      backdrop: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=1200&h=600&fit=crop',
      url: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8',
      rating: '9.1',
      year: '2024',
      plot: 'رحلة ملحمية لفتاة شجاعة تبحث عن تنين صغير أنقذته، لتكتشف سرًا يغيّر مجرى حياتها بالكامل.',
    },
    {
      id: 'demo_movie_3',
      kind: 'movie',
      name: 'Big Buck Bunny (HDR Showcase)',
      group: 'Animation & Fantasy',
      logo: 'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=400&h=600&fit=crop',
      backdrop: 'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=1200&h=600&fit=crop',
      url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      rating: '8.4',
      year: '2024',
      plot: 'فيلم أنيميشن قصير عالي الدقة لاختبار الألوان والتدفق السريع على الشاشات الكبيرة والموبايل.',
    },
    {
      id: 'demo_series_1',
      kind: 'series',
      name: 'Basha Originals: Tech Frontiers',
      group: 'Documentary Series',
      logo: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=400&h=600&fit=crop',
      backdrop: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=1200&h=600&fit=crop',
      url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
      rating: '9.3',
      year: '2026',
      plot: 'سلسلة وثائقية تستكشف أحدث تقنيات الذكاء الاصطناعي والفضاء والبث فائق الجودة حول العالم.',
    },
  ];

  const channels: ChannelItem[] = rawChannels.map((c) => ({
    ...c,
    playlistId: DEMO_PLAYLIST_ID,
    normalizedName: normalizeSearchText(c.name),
  }));

  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const baseStart = Math.floor(now / hour) * hour;

  const epg: EpgProgram[] = [
    {
      id: 'epg_1',
      channelId: 'basha.sports.4k',
      title: 'ستوديو تحليل دوري الأبطال — مباشر',
      description: 'تغطية حصرية قبل انطلاق القمة الأوروبية وتحليل التشكيلات بأعلى جودة 4K.',
      start: baseStart,
      end: baseStart + 2 * hour,
      category: 'Sports',
    },
    {
      id: 'epg_2',
      channelId: 'basha.sports.4k',
      title: 'ملخص أهداف الأسبوع — الدوريات الكبرى',
      description: 'أقوى اللقطات والأهداف من الدوري الإنجليزي والإسباني والإيطالي.',
      start: baseStart + 2 * hour,
      end: baseStart + 4 * hour,
      category: 'Sports',
    },
    {
      id: 'epg_3',
      channelId: 'basha.cinema.hd',
      title: 'سهرة الأكشن: العرض الأول حصريًا',
      description: 'فيلم سهرة بدون فواصل إعلانية بجودة سينمائية وصوت محيطي.',
      start: baseStart,
      end: baseStart + 2 * hour,
      category: 'Movie',
    },
    {
      id: 'epg_4',
      channelId: 'aljazeera.ar',
      title: 'النشرة الإخبارية الرئيسية',
      description: 'متابعة لحظية لأبرز الأحداث العربية والعالمية على مدار الساعة.',
      start: baseStart,
      end: baseStart + hour,
      category: 'News',
    },
    {
      id: 'epg_5',
      channelId: 'aljazeera.ar',
      title: 'حصاد اليوم — تغطية خاصة',
      description: 'تحليل شامل لأهم الملفات السياسية والاقتصادية.',
      start: baseStart + hour,
      end: baseStart + 2 * hour,
      category: 'News',
    },
    {
      id: 'epg_6',
      channelId: 'aljazeera.doc',
      title: 'أسرار المحيطات العميقة',
      description: 'رحلة استكشافية نادرة داخل أعمق مناطق البحار والمحيطات.',
      start: baseStart,
      end: baseStart + 2 * hour,
      category: 'Documentary',
    },
    {
      id: 'epg_7',
      channelId: 'france24.ar',
      title: 'العالم اليوم — بث مباشر',
      description: 'تقارير ميدانية ومقابلات حصرية من مختلف عواصم العالم.',
      start: baseStart,
      end: baseStart + hour,
      category: 'News',
    },
    {
      id: 'epg_8',
      channelId: 'basha.kids',
      title: 'مغامرات التنين الصغير',
      description: 'حلقات كرتون ممتعة وآمنة للأطفال بجودة فائقة.',
      start: baseStart,
      end: baseStart + 2 * hour,
      category: 'Kids',
    },
  ];

  const playlist: PlaylistSource = {
    id: DEMO_PLAYLIST_ID,
    name: 'Basha Showcase (قنوات تجريبية مجانية)',
    type: 'demo',
    addedAt: now,
    lastSyncedAt: now,
    channelCount: channels.filter((c) => c.kind === 'live').length,
    movieCount: channels.filter((c) => c.kind === 'movie').length,
    seriesCount: channels.filter((c) => c.kind === 'series').length,
    accountInfo: {
      status: 'Active',
      expDate: 'Unlimited',
      maxConnections: '4',
      activeCons: '1',
    },
  };

  return { playlist, channels, epg };
}
