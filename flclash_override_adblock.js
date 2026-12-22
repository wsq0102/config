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

  function speedGroups(prefix, nodes, source) {
    const auto = prefix + "自动";
    const low = prefix + "低倍";
    const lowNodes = nodes.filter((name) => lowMultiplierPattern.test(name));
    const regularNodes = nodes.filter((name) => !lowMultiplierPattern.test(name));
    const test = (name, proxies, filters = {}) => ({
      name,
      type: "url-test",
      url: "http://www.gstatic.com/generate_204",
      interval: 300,
      tolerance: 50,
      ...(proxies.length ? { proxies } : {}),
      ...source,
      ...filters,
      "exclude-type": "direct|reject",
      "empty-fallback": "REJECT",
    });

    // 静态订阅只有一类节点时共享测速；完全无节点时不回退到直连。
    if (!hasProviders) {
      return [
        regularNodes.length ? test(auto, regularNodes) : select(auto, [lowNodes.length ? low : "拒绝"]),
        lowNodes.length ? test(low, lowNodes) : select(low, [regularNodes.length ? auto : "拒绝"]),
      ];
    }

    // 动态节点在覆写时尚不可见。没有已知普通节点时，自动组也接纳低倍，
    // 以免订阅只有低倍节点时连规则更新都不可用。
    const autoSource = regularNodes.length
      ? { "exclude-filter": source["exclude-filter"] + "|" + lowMultiplierPattern.source }
      : {};
    return [
      test(auto, regularNodes.length ? regularNodes : nodes, autoSource),
      test(low, lowNodes, { filter: lowMultiplierPattern.source }),
    ];
  }

  const baseChoices = ["直连", "拒绝", ...allNodes];
  const manualChoices = hasProviders ? ["自动", "低倍", ...baseChoices] : ["低倍", "自动", ...baseChoices];
  const proxyFirstChoices = ["手动", "低倍", "自动", ...baseChoices];
  const directFirstChoices = ["直连", "低倍", "自动", ...baseChoices];

  config.proxies = [
    ...filteredProxies,
    { name: "直连", type: "direct" },
    { name: "拒绝", type: "reject" },
  ];

  config["proxy-groups"] = [
    ...speedGroups("", allNodes, normalSource),
    ...speedGroups("AI", aiNodes, aiSource),
    select("手动", manualChoices, normalSource),
    // 默认拒绝；切换为直连可临时排查误杀或兼容性问题。
    select("广告", ["拒绝", "直连"]),
    // 不引用通用手动、低倍或自动组，防止间接选中香港节点。
    select("AI", ["AI自动", "AI低倍", "直连", "拒绝", ...aiNodes], aiSource),
    select("流媒", proxyFirstChoices, normalSource),
    select("谷歌", proxyFirstChoices, normalSource),
    select("TG", proxyFirstChoices, normalSource),
    select("微软", directFirstChoices, normalSource),
    select("国内", directFirstChoices, normalSource),
    select("海外", proxyFirstChoices, normalSource),
    select("漏网之鱼", ["直连", ...proxyFirstChoices], normalSource),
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

  config.rules = [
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

    // 自定义分流优先于业务分类，但不覆盖本机、局域网和广告规则。
    "RULE-SET,directRules,国内",
    "RULE-SET,proxyRules,海外",

    "DOMAIN-SUFFIX,openai.com,AI",
    "DOMAIN-SUFFIX,chatgpt.com,AI",
    "DOMAIN-SUFFIX,oaistatic.com,AI",
    "DOMAIN-SUFFIX,oaiusercontent.com,AI",
    "DOMAIN-SUFFIX,ai.com,AI",
    "DOMAIN-SUFFIX,anthropic.com,AI",
    "DOMAIN-SUFFIX,claude.ai,AI",
    "DOMAIN-SUFFIX,perplexity.ai,AI",
    "DOMAIN-SUFFIX,poe.com,AI",
    "DOMAIN-SUFFIX,gemini.google.com,AI",
    "DOMAIN-SUFFIX,x.ai,AI",
    "DOMAIN-SUFFIX,grok.com,AI",
    "DOMAIN-KEYWORD,openai,AI",
    "DOMAIN-KEYWORD,chatgpt,AI",
    "DOMAIN-KEYWORD,claude,AI",
    "DOMAIN-KEYWORD,perplexity,AI",
    "DOMAIN-KEYWORD,grok,AI",

    "DOMAIN-SUFFIX,netflix.com,流媒",
    "DOMAIN-SUFFIX,nflxvideo.net,流媒",
    "DOMAIN-SUFFIX,nflximg.net,流媒",
    "DOMAIN-SUFFIX,nflxso.net,流媒",
    "DOMAIN-SUFFIX,nflxext.com,流媒",
    "DOMAIN-SUFFIX,fast.com,流媒",
    "DOMAIN-SUFFIX,disneyplus.com,流媒",
    "DOMAIN-SUFFIX,disney-plus.net,流媒",
    "DOMAIN-SUFFIX,dssott.com,流媒",
    "DOMAIN-SUFFIX,bamgrid.com,流媒",
    "DOMAIN-SUFFIX,hotstar.com,流媒",
    "DOMAIN-SUFFIX,hotstarext.com,流媒",
    "DOMAIN-SUFFIX,hulu.com,流媒",
    "DOMAIN-SUFFIX,hbomax.com,流媒",
    "DOMAIN-SUFFIX,hbo.com,流媒",
    "DOMAIN-SUFFIX,max.com,流媒",
    "DOMAIN-SUFFIX,primevideo.com,流媒",
    "DOMAIN-SUFFIX,amazonvideo.com,流媒",
    "DOMAIN-SUFFIX,media-amazon.com,流媒",
    "DOMAIN-SUFFIX,music.amazon.com,流媒",
    "DOMAIN-SUFFIX,peacocktv.com,流媒",
    "DOMAIN-SUFFIX,paramountplus.com,流媒",
    "DOMAIN-SUFFIX,pplusstatic.com,流媒",
    "DOMAIN-SUFFIX,pluto.tv,流媒",
    "DOMAIN-SUFFIX,discoveryplus.com,流媒",
    "DOMAIN-SUFFIX,dplus-ph-ww.com,流媒",
    "DOMAIN-SUFFIX,dazn.com,流媒",
    "DOMAIN-SUFFIX,dazn-api.com,流媒",
    "DOMAIN-SUFFIX,mubi.com,流媒",
    "DOMAIN-SUFFIX,crave.ca,流媒",
    "DOMAIN-SUFFIX,tver.jp,流媒",
    "DOMAIN-SUFFIX,bbciplayer.com,流媒",
    "DOMAIN-KEYWORD,iplayer,流媒",
    "DOMAIN-SUFFIX,spotify.com,流媒",
    "DOMAIN-SUFFIX,scdn.co,流媒",
    "DOMAIN-SUFFIX,spotifycdn.com,流媒",
    "DOMAIN-SUFFIX,tidal.com,流媒",
    "DOMAIN-SUFFIX,soundcloud.com,流媒",
    "DOMAIN-SUFFIX,sndcdn.com,流媒",
    "DOMAIN-SUFFIX,deezer.com,流媒",
    "DOMAIN-SUFFIX,dzcdn.net,流媒",
    "DOMAIN-SUFFIX,pandora.com,流媒",
    "DOMAIN-SUFFIX,music.apple.com,流媒",
    "DOMAIN-SUFFIX,applemusic.com,流媒",
    "DOMAIN-SUFFIX,tubi.tv,流媒",
    "DOMAIN-SUFFIX,plex.tv,流媒",
    "DOMAIN-SUFFIX,viki.com,流媒",
    "DOMAIN-SUFFIX,viu.com,流媒",
    "DOMAIN-SUFFIX,crunchyroll.com,流媒",
    "DOMAIN-SUFFIX,abema.tv,流媒",
    "DOMAIN-SUFFIX,twitch.tv,流媒",
    "DOMAIN-SUFFIX,ttvnw.net,流媒",
    "DOMAIN-SUFFIX,nicochannel.jp,流媒",
    "DOMAIN-SUFFIX,nicovideo.jp,流媒",
    "DOMAIN-SUFFIX,tv.apple.com,流媒",
    "DOMAIN-SUFFIX,youtube.com,流媒",
    "DOMAIN-SUFFIX,googlevideo.com,流媒",
    "DOMAIN-SUFFIX,ytimg.com,流媒",
    "DOMAIN-SUFFIX,youtu.be,流媒",
    "DOMAIN-KEYWORD,youtube,流媒",
    "DOMAIN-KEYWORD,netflix,流媒",
    "DOMAIN-KEYWORD,disney,流媒",
    "DOMAIN-KEYWORD,hulu,流媒",
    "DOMAIN-KEYWORD,primevideo,流媒",
    "DOMAIN-KEYWORD,peacock,流媒",
    "DOMAIN-KEYWORD,paramount,流媒",
    "DOMAIN-KEYWORD,spotify,流媒",
    "DOMAIN-KEYWORD,crunchyroll,流媒",
    "DOMAIN-KEYWORD,netflixcdn,流媒",
    "DOMAIN-KEYWORD,discoveryplus,流媒",
    "DOMAIN-KEYWORD,dazn,流媒",
    "DOMAIN-KEYWORD,deezer,流媒",
    "DOMAIN-KEYWORD,pandora,流媒",
    "DOMAIN-KEYWORD,soundcloud,流媒",
    "DOMAIN-KEYWORD,applemusic,流媒",
    "DOMAIN-KEYWORD,twitch,流媒",

    "DOMAIN-SUFFIX,google.com,谷歌",
    "DOMAIN-SUFFIX,googleapis.com,谷歌",
    "DOMAIN-SUFFIX,gstatic.com,谷歌",
    "DOMAIN-SUFFIX,googleusercontent.com,谷歌",
    "DOMAIN-SUFFIX,ggpht.com,谷歌",
    "DOMAIN-SUFFIX,appspot.com,谷歌",
    "DOMAIN-KEYWORD,google,谷歌",

    "DOMAIN-SUFFIX,telegram.org,TG",
    "DOMAIN-SUFFIX,t.me,TG",
    "DOMAIN-SUFFIX,tdesktop.com,TG",
    "DOMAIN-SUFFIX,telegra.ph,TG",
    "DOMAIN-SUFFIX,telesco.pe,TG",
    "IP-CIDR,91.108.4.0/22,TG,no-resolve",
    "IP-CIDR,91.108.8.0/22,TG,no-resolve",
    "IP-CIDR,91.108.12.0/22,TG,no-resolve",
    "IP-CIDR,91.108.16.0/22,TG,no-resolve",
    "IP-CIDR,91.108.56.0/22,TG,no-resolve",
    "IP-CIDR,149.154.160.0/20,TG,no-resolve",
    "IP-CIDR6,2001:67c:4e8::/48,TG,no-resolve",
    "IP-CIDR6,2001:b28:f23d::/48,TG,no-resolve",
    "IP-CIDR6,2001:b28:f23f::/48,TG,no-resolve",

    "DOMAIN-SUFFIX,microsoft.com,微软",
    "DOMAIN-SUFFIX,microsoftonline.com,微软",
    "DOMAIN-SUFFIX,live.com,微软",
    "DOMAIN-SUFFIX,office.com,微软",
    "DOMAIN-SUFFIX,office365.com,微软",
    "DOMAIN-SUFFIX,outlook.com,微软",
    "DOMAIN-SUFFIX,onedrive.com,微软",
    "DOMAIN-SUFFIX,sharepoint.com,微软",
    "DOMAIN-SUFFIX,windows.com,微软",
    "DOMAIN-SUFFIX,windows.net,微软",
    "DOMAIN-SUFFIX,msftconnecttest.com,微软",
    "DOMAIN-SUFFIX,msftncsi.com,微软",
    "DOMAIN-SUFFIX,bing.com,微软",
    "DOMAIN-SUFFIX,xboxlive.com,微软",
    "DOMAIN-KEYWORD,microsoft,微软",

    "IP-CIDR,100.64.0.0/10,国内,no-resolve",
    "GEOSITE,CN,国内",
    "GEOIP,CN,国内",
    "GEOSITE,geolocation-!cn,海外",

    "MATCH,漏网之鱼",
  ];

  return config;
}
