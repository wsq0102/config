function main(config) {
  config.mode = "rule";
  const excludedNodeNamePattern = /剩余|流量|套餐|到期|更新|订阅|群组|重置|官网/;
  const hongKongPattern = /香港|港[区區岛島]|🇭🇰|hk|hong[\s._-]*kong/i;
  // 必须带倍率单位，避免将版本号（如 v2.0.1）或 IP 地址识别为低倍。
  const lowMultiplierPattern = /(?:^|[^0-9.])0\.[0-9]+\s*(?:[xX](?:$|[^a-zA-Z0-9])|倍|×)/;
  const filteredProxies = (Array.isArray(config.proxies) ? config.proxies : []).filter(
    (proxy) =>
      proxy &&
      typeof proxy.name === "string" &&
      proxy.name.trim() &&
      !["DIRECT", "REJECT", "直连", "拒绝"].includes(proxy.name) &&
      !excludedNodeNamePattern.test(proxy.name),
  );
  const allNodes = filteredProxies
    .filter((proxy) => !/^(direct|reject)$/i.test(proxy.type))
    .map((proxy) => proxy.name);
  const autoNodes = [];
  const lowNodes = [];
  for (const name of allNodes) {
    if (lowMultiplierPattern.test(name)) lowNodes.push(name);
    else autoNodes.push(name);
  }
  const aiNodes = allNodes.filter((name) => !hongKongPattern.test(name));
  const providerNames = Object.keys(config["proxy-providers"] || {});
  const hasProviders = providerNames.length > 0;

  // 动态订阅由内核加载，手选和测速都要应用与静态节点相同的过滤条件。
  const providerSource = (exclude) =>
    hasProviders ? { use: providerNames, "exclude-filter": exclude } : {};
  function providerPositions(index) {
    const positions = {};
    for (const provider of providerNames) positions[provider] = index;
    return positions;
  }
  const normalSource = providerSource(excludedNodeNamePattern.source);
  const autoSource = providerSource(excludedNodeNamePattern.source + "|" + lowMultiplierPattern.source);
  const aiSource = providerSource(
    "(?i)" + excludedNodeNamePattern.source + "|" + hongKongPattern.source,
  );
  const select = (name, proxies, source = {}) => ({
    name,
    type: "select",
    proxies: [...new Set(proxies)],
    ...source,
  });

  // 自动只测速普通节点，不回退到低倍节点。
  const testSettings = {
    自动: { interval: 180, tolerance: 20 },
    低倍: { interval: 600, tolerance: 50 },
  };
  const testUrl = "http://www.gstatic.com/generate_204";
  function speedTest(name, proxies, source) {
    if (!hasProviders && !proxies.length) return select(name, ["拒绝"]);
    return {
      name,
      type: "url-test",
      url: testUrl,
      lazy: true,
      ...testSettings[name],
      ...(proxies.length ? { proxies } : {}),
      ...source,
      "exclude-type": "direct|reject",
      "empty-fallback": "REJECT",
    };
  }

  function lowMultiplierGroup() {
    // 只有缺少低倍节点时才回退到自动；全是低倍时仍独立测速。
    if (!hasProviders && !lowNodes.length) {
      return select("低倍", [autoNodes.length ? "自动" : "拒绝"]);
    }
    const source = hasProviders ? { ...normalSource, filter: lowMultiplierPattern.source } : {};
    if (lowNodes.length) return speedTest("低倍", lowNodes, source);

    // 动态节点尚未加载时，先尝试订阅中的低倍节点，再回退到自动组。
    return {
      name: "低倍",
      type: "fallback",
      url: testUrl,
      interval: testSettings.低倍.interval,
      lazy: true,
      ...source,
      "use-position": providerPositions(0),
      "exclude-type": "direct|reject",
      "empty-fallback": "REJECT",
      proxies: ["自动"],
    };
  }

  // 业务组默认跟随「手动」；微软、国内和漏网之鱼优先直连。
  const choices = ["手动", "自动", "低倍", "直连", "拒绝"];
  const business = (name, preferred = "手动") =>
    select(name, [preferred, ...choices, ...allNodes], normalSource);
  config.proxies = [
    ...filteredProxies,
    { name: "直连", type: "direct" },
    { name: "拒绝", type: "reject" },
  ];

  config["proxy-groups"] = [
    speedTest("自动", autoNodes, autoSource),
    lowMultiplierGroup(),
    select("手动", ["低倍", "自动", ...allNodes], normalSource),
    select("广告", ["拒绝", "直连"]),
    // AI 先列五项通用策略，再列非香港节点；通用策略使用各自的节点范围。
    select("AI", [...choices, ...aiNodes], aiSource),
    business("流媒"),
    business("谷歌"),
    business("TG"),
    business("微软", "直连"),
    select("国内", ["直连", ...choices]),
    business("海外"),
    business("漏网之鱼", "直连"),
  ];

  config["rule-providers"] = {
    ...(config["rule-providers"] || {}),
    // Anti-AD：覆盖广告、跟踪和常见推广域名。
    antiAdRules: {
      type: "http",
      behavior: "domain",
      format: "yaml",
      url: "https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-clash.yaml",
      path: "./ruleset/anti-ad-clash.yaml",
      interval: 86400,
      proxy: "自动",
    },
    // Blackmatrix7 的移动端综合广告规则（经典规则 + 域名规则）。
    blackmatrixAdvertisingRules: {
      type: "http",
      behavior: "classical",
      format: "yaml",
      url: "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Advertising/Advertising.yaml",
      path: "./ruleset/blackmatrix7-advertising.yaml",
      interval: 86400,
      proxy: "自动",
    },
    blackmatrixAdvertisingDomainRules: {
      type: "http",
      behavior: "domain",
      format: "yaml",
      url: "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Advertising/Advertising_Domain.yaml",
      path: "./ruleset/blackmatrix7-advertising-domain.yaml",
      interval: 86400,
      proxy: "自动",
    },
    directRules: {
      type: "http",
      behavior: "classical",
      url: "https://raw.githubusercontent.com/wsq0102/config/master/direct.yaml",
      path: "./ruleset/direct.yaml",
      interval: 3600,
      proxy: "自动",
    },
    proxyRules: {
      type: "http",
      behavior: "classical",
      url: "https://raw.githubusercontent.com/wsq0102/config/master/proxy.yaml",
      path: "./ruleset/proxy.yaml",
      interval: 3600,
      proxy: "自动",
    },
  };

  config.dns = {
    enable: true,
    listen: "0.0.0.0:53",
    ipv6: false,
    "enhanced-mode": "fake-ip",
    // 让 DNS 查询也遵循下面的分流规则，广告域名可在解析阶段尽早被拒绝。
    "respect-rules": true,
    // 代理节点自身的域名不走分流规则，避免 fake-ip / 规则解析形成循环。
    "proxy-server-nameserver": ["223.5.5.5", "114.114.114.114"],
    nameserver: ["223.5.5.5", "114.114.114.114", "119.28.28.28"],
    fallback: ["223.6.6.6", "114.114.115.115"],
    "fake-ip-filter": [
      "*.lan",
      "*.local",
      "localhost",
      "time.*",
      "time.*.com",
      "ntp.*",
      "ntp.*.com",
    ],
  };

  // 只在明确属于该业务的域名下匹配子域。共享域名上的专用主机用 DOMAIN。
  const suffixRules = (policy, domains) =>
    domains.map((domain) => "DOMAIN-SUFFIX," + domain + "," + policy);

  const localRules = [
    // 本机和局域网始终直连，不受「国内」策略组选择的影响。
    "DOMAIN,localhost,DIRECT",
    "DOMAIN-SUFFIX,local,DIRECT",
    "DOMAIN-SUFFIX,lan,DIRECT",
    "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
    "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
    "IP-CIDR,169.254.0.0/16,DIRECT,no-resolve",
    "IP-CIDR6,::1/128,DIRECT,no-resolve",
    "IP-CIDR6,fc00::/7,DIRECT,no-resolve",
    "IP-CIDR6,fe80::/10,DIRECT,no-resolve",
  ];

  // 广告源会误拦 FCM 推送主机；gvt2 连通性检测只对 Play 商店放行。
  const googlePlayExceptions = [
    "DOMAIN,mtalk.google.com,谷歌",
    "AND,((DOMAIN-SUFFIX,gvt2.com),(PROCESS-NAME,com.android.vending)),谷歌",
  ];

  const adRules = [
    // 去广告规则必须放在业务分流规则之前，避免广告请求被送入代理。
    "GEOSITE,category-ads-all,广告",
    "RULE-SET,antiAdRules,广告",
    "RULE-SET,blackmatrixAdvertisingDomainRules,广告",
    // 经典规则包含 IP 段，不为匹配广告 IP 额外解析域名。
    "RULE-SET,blackmatrixAdvertisingRules,广告,no-resolve",
    // 远程规则不可用时的内置兜底规则。
    "DOMAIN-SUFFIX,doubleclick.net,广告",
    "DOMAIN-SUFFIX,googlesyndication.com,广告",
    "DOMAIN-SUFFIX,googleadservices.com,广告",
    "DOMAIN-SUFFIX,adnxs.com,广告",
    "DOMAIN-SUFFIX,adsrvr.org,广告",
    "DOMAIN-SUFFIX,adform.net,广告",
    "DOMAIN-SUFFIX,scorecardresearch.com,广告",
    "DOMAIN-SUFFIX,app-measurement.com,广告",
    "DOMAIN-SUFFIX,umeng.com,广告",
    "DOMAIN-SUFFIX,umengcloud.com,广告",
    "DOMAIN-SUFFIX,cnzz.com,广告",
    "DOMAIN-SUFFIX,adsame.com,广告",
    "DOMAIN-SUFFIX,tanx.com,广告",
    "DOMAIN-SUFFIX,amazon-adsystem.com,广告",
    "DOMAIN-SUFFIX,advertising.com,广告",
    "DOMAIN-SUFFIX,criteo.com,广告",
    "DOMAIN-SUFFIX,criteo.net,广告",
    "DOMAIN-SUFFIX,taboola.com,广告",
    "DOMAIN-SUFFIX,outbrain.com,广告",
    "DOMAIN-SUFFIX,adcolony.com,广告",
    "DOMAIN-SUFFIX,vungle.com,广告",
    "DOMAIN-SUFFIX,ironsource.com,广告",
    "DOMAIN-SUFFIX,unityads.unity3d.com,广告",
  ];

  const customRules = [
    // 自定义分流优先于业务分类，但不覆盖本机、局域网和广告规则。
    "RULE-SET,directRules,国内",
    "RULE-SET,proxyRules,海外",
  ];

  // 专用入口必须早于 Google、微软及 GitHub 通用域名。
  const aiRules = [
    ...suffixRules("AI", [
      "openai.com", "chatgpt.com", "oaistatic.com", "oaiusercontent.com", "ai.com",
      "anthropic.com", "claude.ai", "claude.com", "claudeusercontent.com",
      "perplexity.ai", "poe.com", "x.ai", "grok.com",
      "gemini.google.com", "aistudio.google.com", "generativelanguage.googleapis.com",
      "copilot.microsoft.com", "githubcopilot.com",
    ]),
    "DOMAIN,copilot-proxy.githubusercontent.com,AI",
    "DOMAIN,origin-tracker.githubusercontent.com,AI",
    "DOMAIN,copilot-telemetry.githubusercontent.com,AI",
  ];

  // 代码托管、软件包与镜像下载明确走海外；Copilot 仍由前面的 AI 规则接管。
  const overseasRules = [
    ...suffixRules("海外", [
      "github.com", "githubusercontent.com", "githubassets.com", "github.io", "github.dev", "ghcr.io",
      "docker.io", "docker.com", "dockerstatic.com", "dhi.io",
      "npmjs.com", "npmjs.org", "pypi.org", "pythonhosted.org", "pypi.python.org",
    ]),
    // GitHub 发布包和 Docker 镜像层：不匹配整个 S3 或 Cloudflare 存储域名。
    "DOMAIN,github-cloud.s3.amazonaws.com,海外",
    "DOMAIN,github-production-release-asset-2e65be.s3.amazonaws.com,海外",
    "DOMAIN,github-production-repository-file-5c1aeb.s3.amazonaws.com,海外",
    "DOMAIN,github-production-user-asset-6210df.s3.amazonaws.com,海外",
    "DOMAIN,docker-images-prod.6aa30f8b08e16409b46e0173d6de2f56.r2.cloudflarestorage.com,海外",
  ];

  // 安装包也可能交给系统下载管理器，下载域名需独立于商店包名匹配。
  const googlePlayRules = [
    ...suffixRules("谷歌", ["googleplay.com", "gvt1.com", "xn--ngstr-lra8j.com", "gvt3.com"]),
    "DOMAIN,services.googleapis.cn,谷歌",
    "DOMAIN,play.googleapis.cn,谷歌",
    "DOMAIN,connectivitycheck.android.com,谷歌",
    // 商店使用共享 CDN 或只有目标 IP 时，优先于流媒体及地区规则。
    "PROCESS-NAME,com.android.vending,谷歌",
  ];

  // 流媒优先于谷歌通用规则；共享平台只匹配对应的播放、接口和资源主机。
  const mediaRules = [
    ...suffixRules("流媒", [
      // YouTube、YouTube Music、嵌入播放器和视频分发。
      "youtube.com", "youtu.be", "googlevideo.com", "ytimg.com", "youtube-nocookie.com",
      "youtubei.googleapis.com", "youtube.googleapis.com", "youtubeembeddedplayer.googleapis.com",
      "youtubekids.com", "youtubeeducation.com", "yt.be", "youtube.tv", "youtubegaming.com",
      "youtube.com.hk", "youtube.com.tw", "youtube.co.jp", "youtube.co.uk",

      // Netflix、Disney+、Hulu、HBO Max、Prime Video、Apple TV+。
      "netflix.com", "netflix.net", "netflix.ca", "nflxvideo.net", "nflximg.net", "nflximg.com",
      "nflxso.net", "nflxext.com", "nflxsearch.net", "fast.com",
      "disneyplus.com", "disney-plus.net", "disneystreaming.com", "streamingdisney.net",
      "dssott.com", "bamgrid.com", "bamtech.net", "hotstar.com", "hotstarext.com",
      "hulu.com", "hulu.jp", "huluim.com", "hulustream.com",
      "hbomax.com", "hbomaxcdn.com", "hbo.com", "hbogo.com", "max.com",
      "primevideo.com", "amazonvideo.com", "aiv-cdn.net", "aiv-delivery.net", "pv-cdn.net",
      "tv.apple.com",

      // 其他点播、体育和动漫平台。
      "peacocktv.com", "paramountplus.com", "pplusstatic.com", "pluto.tv",
      "discoveryplus.com", "dplus-ph-ww.com", "dazn.com", "dazn-api.com",
      "mubi.com", "crave.ca", "tver.jp", "bbciplayer.com", "tubi.tv", "plex.tv",
      "viki.com", "viu.com", "crunchyroll.com", "abema.tv", "nicochannel.jp", "nicovideo.jp",

      // 直播、视频分享和短视频。
      "twitch.tv", "ttvnw.net", "jtvnw.net", "twitchcdn.net", "twitchsvc.net", "ext-twitch.tv",
      "vimeo.com", "vimeocdn.com", "dailymotion.com", "dmcdn.net",
      "tiktok.com", "tiktokv.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com",
      "tiktokv.us", "tiktokv.eu", "ttlivecdn.com",

      // 音乐。
      "music.amazon.com", "music.apple.com", "applemusic.com",
      "spotify.com", "scdn.co", "spotifycdn.com", "spotifycdn.net", "spoti.fi", "spotify.link",
      "tidal.com", "soundcloud.com", "sndcdn.com", "deezer.com", "dzcdn.net", "pandora.com",
    ]),
    "DOMAIN,yt3.googleusercontent.com,流媒",
    "DOMAIN,yt3.ggpht.com,流媒",
    "DOMAIN,youtube-ui.l.google.com,流媒",
    "DOMAIN,wide-youtube.l.google.com,流媒",
    "DOMAIN,atv-ps.amazon.com,流媒",
    "DOMAIN,uts-api.itunes.apple.com,流媒",
    "DOMAIN,play-edge.itunes.apple.com,流媒",
    "DOMAIN,np-edge.itunes.apple.com,流媒",
    "DOMAIN,hls.itunes.apple.com,流媒",
    "DOMAIN,hls-amt.itunes.apple.com,流媒",
    "DOMAIN,audio-ak-spotify-com.akamaized.net,流媒",
    "DOMAIN,audio4-ak-spotify-com.akamaized.net,流媒",
  ];

  const googleRules = suffixRules("谷歌", [
    "google.com", "google.com.hk", "google.com.tw", "google.co.jp", "google.co.uk",
    "googleapis.com", "gstatic.com", "googleusercontent.com", "ggpht.com", "appspot.com",
    "gmail.com", "googlemail.com", "googledrive.com",
  ]);

  const telegramRules = [
    ...suffixRules("TG", ["telegram.org", "t.me", "tdesktop.com", "telegra.ph", "telesco.pe"]),
    "IP-CIDR,91.108.4.0/22,TG,no-resolve",
    "IP-CIDR,91.108.8.0/22,TG,no-resolve",
    "IP-CIDR,91.108.12.0/22,TG,no-resolve",
    "IP-CIDR,91.108.16.0/22,TG,no-resolve",
    "IP-CIDR,91.108.56.0/22,TG,no-resolve",
    "IP-CIDR,149.154.160.0/20,TG,no-resolve",
    "IP-CIDR6,2001:67c:4e8::/48,TG,no-resolve",
    "IP-CIDR6,2001:b28:f23d::/48,TG,no-resolve",
    "IP-CIDR6,2001:b28:f23f::/48,TG,no-resolve",
  ];

  const microsoftRules = [
    // 网络连通性检测单独直连；系统更新、办公及云盘由微软组统一控制。
    ...suffixRules("DIRECT", ["msftconnecttest.com", "msftncsi.com"]),
    ...suffixRules("微软", [
      "windowsupdate.com", "windows.com", "windows.net",
      "office.com", "office.net", "office365.com", "microsoft365.com", "outlook.com",
      "onedrive.com", "1drv.com", "1drv.ms", "sharepoint.com",
      "microsoft.com", "microsoftonline.com", "live.com", "bing.com", "xboxlive.com",
    ]),
  ];

  const geoRules = [
    "IP-CIDR,100.64.0.0/10,国内,no-resolve",
    // 能按域名判定就不为 GEOIP 提前解析；未知域名仍保留国内 IP 兜底。
    "GEOSITE,CN,国内",
    "GEOSITE,geolocation-!cn,海外",
    "GEOIP,CN,国内",
    "MATCH,漏网之鱼",
  ];

  config.rules = [
    ...localRules,
    ...googlePlayExceptions,
    ...adRules,
    ...customRules,
    ...aiRules,
    ...overseasRules,
    ...googlePlayRules,
    ...mediaRules,
    ...googleRules,
    ...telegramRules,
    ...microsoftRules,
    ...geoRules,
  ];

  return config;
}
