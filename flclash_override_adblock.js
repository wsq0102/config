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
  const aiNodes = allNodes.filter((name) => !hongKongPattern.test(name));
  const providerNames = Object.keys(config["proxy-providers"] || {});
  const hasProviders = providerNames.length > 0;

  // 动态订阅由内核加载，手选和测速都要应用与静态节点相同的过滤条件。
  const providerSource = (exclude) =>
    hasProviders ? { use: providerNames, "exclude-filter": exclude } : {};
  const normalSource = providerSource(excludedNodeNamePattern.source);
  const aiSource = providerSource(
    "(?i)" + excludedNodeNamePattern.source + "|" + hongKongPattern.source,
  );
  const select = (name, proxies, source = {}) => ({
    name,
    type: "select",
    proxies: [...new Set(proxies)],
    ...source,
  });

  // 测速周期（秒）与切换容差（毫秒）。极速看延迟，低倍看流量倍率。
  const testSettings = {
    极速: { interval: 180, tolerance: 20 },
    自动: { interval: 300, tolerance: 30 },
    低倍: { interval: 600, tolerance: 50 },
    AI自动: { interval: 300, tolerance: 50 },
    AI低倍: { interval: 600, tolerance: 50 },
  };
  const testUrl = "http://www.gstatic.com/generate_204";
  function speedTest(name, proxies, source, fallback = "拒绝") {
    if (!hasProviders && !proxies.length) return select(name, [fallback]);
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

  function speedGroups(prefix, nodes, source) {
    const auto = prefix + "自动";
    const low = prefix + "低倍";
    const lowNodes = nodes.filter((name) => lowMultiplierPattern.test(name));
    const regularNodes = nodes.filter((name) => !lowMultiplierPattern.test(name));

    // 纯静态订阅缺一类时复用另一组；两类都没有时拒绝，不静默直连。
    if (!hasProviders) {
      return [
        speedTest(auto, regularNodes, source, lowNodes.length ? low : "拒绝"),
        speedTest(low, lowNodes, source, regularNodes.length ? auto : "拒绝"),
      ];
    }

    // 动态订阅尚未展开。没有已知普通节点时，自动也接纳低倍，保证规则可更新。
    const autoSource = regularNodes.length
      ? { ...source, "exclude-filter": source["exclude-filter"] + "|" + lowMultiplierPattern.source }
      : source;
    const autoGroup = speedTest(auto, regularNodes.length ? regularNodes : nodes, autoSource);
    const lowSource = { ...source, filter: lowMultiplierPattern.source };
    if (lowNodes.length) return [autoGroup, speedTest(low, lowNodes, lowSource)];

    // Concord 的 use-position 将动态低倍节点排在兜底组之前。没有低倍时
    // 仍能播放视频；AI 只能退回 AI自动，不能经由极速选到香港节点。
    const positions = {};
    for (const provider of providerNames) positions[provider] = 0;
    return [autoGroup, {
      name: low,
      type: "fallback",
      url: testUrl,
      interval: testSettings[low].interval,
      lazy: true,
      ...lowSource,
      "use-position": positions,
      "exclude-type": "direct|reject",
      "empty-fallback": "REJECT",
      proxies: [prefix ? auto : "极速"],
    }];
  }

  // 普通业务只列策略，完整节点列表集中在手动组；AI 保留独立的非香港列表。
  const choices = ["极速", "自动", "低倍", "手动", "直连", "拒绝"];
  const business = (name, preferred) => select(name, [preferred, ...choices]);
  config.proxies = [
    ...filteredProxies,
    { name: "直连", type: "direct" },
    { name: "拒绝", type: "reject" },
  ];

  config["proxy-groups"] = [
    speedTest("极速", allNodes, normalSource),
    ...speedGroups("", allNodes, normalSource),
    ...speedGroups("AI", aiNodes, aiSource),
    select("手动", ["极速", ...allNodes], normalSource),
    select("广告", ["拒绝", "直连"]),
    select("AI", ["AI自动", "AI低倍", "直连", "拒绝", ...aiNodes], aiSource),
    business("开发", "极速"),
    business("YouTube", "低倍"),
    business("流媒", "低倍"),
    business("谷歌", "极速"),
    business("TG", "极速"),
    business("微软", "直连"),
    business("国内", "直连"),
    business("海外", "极速"),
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

  const developmentRules = suffixRules("开发", [
    // GitHub 网页、API、Raw、Releases、Pages 和容器镜像。
    "github.com", "githubusercontent.com", "githubassets.com", "github.io", "ghcr.io",
    "npmjs.com", "npmjs.org",
    "docker.io", "docker.com",
    "pypi.org", "pythonhosted.org", "pypi.python.org",
  ]);

  const youtubeRules = [
    ...suffixRules("YouTube", [
      "youtube.com", "youtu.be", "googlevideo.com", "ytimg.com", "youtube-nocookie.com",
      "youtubei.googleapis.com", "youtube.googleapis.com", "youtubeembeddedplayer.googleapis.com",
      "youtubekids.com", "youtubeeducation.com", "yt.be",
    ]),
    "DOMAIN,yt3.googleusercontent.com,YouTube",
    "DOMAIN,yt3.ggpht.com,YouTube",
    "DOMAIN,youtube-ui.l.google.com,YouTube",
    "DOMAIN,wide-youtube.l.google.com,YouTube",
  ];

  const mediaRules = suffixRules("流媒", [
    // 视频：不匹配 Amazon 等平台共用的图片域名。
    "netflix.com", "netflix.net", "nflxvideo.net", "nflximg.net", "nflximg.com",
    "nflxso.net", "nflxext.com", "fast.com",
    "disneyplus.com", "disney-plus.net", "dssott.com", "bamgrid.com",
    "hotstar.com", "hotstarext.com", "hulu.com", "hbomax.com", "hbo.com", "max.com",
    "primevideo.com", "amazonvideo.com", "peacocktv.com", "paramountplus.com", "pplusstatic.com",
    "pluto.tv", "discoveryplus.com", "dplus-ph-ww.com", "dazn.com", "dazn-api.com",
    "mubi.com", "crave.ca", "tver.jp", "bbciplayer.com", "tubi.tv", "plex.tv",
    "viki.com", "viu.com", "crunchyroll.com", "abema.tv", "twitch.tv", "ttvnw.net",
    "nicochannel.jp", "nicovideo.jp", "tv.apple.com",
    // 音乐（YouTube Music 由 youtube.com 覆盖）。
    "music.amazon.com", "music.apple.com", "applemusic.com",
    "spotify.com", "scdn.co", "spotifycdn.com", "tidal.com", "soundcloud.com",
    "sndcdn.com", "deezer.com", "dzcdn.net", "pandora.com",
  ]);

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
    ...adRules,
    ...customRules,
    ...aiRules,
    ...developmentRules,
    ...youtubeRules,
    ...mediaRules,
    ...googleRules,
    ...telegramRules,
    ...microsoftRules,
    ...geoRules,
  ];

  return config;
}
