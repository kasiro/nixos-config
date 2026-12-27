{ inputs, ... }:
{
  imports = [
    inputs.zapret2-nix.nixosModules.default
  ];

  disabledModules = [ "services/networking/zapret2.nix" ];

  services.zapret2 = {
    enable = true;

    # Только пресеты с hostlist: обычные сайты не трогаем.
    # general/general-ts намеренно не включаем — у них пустой hostlist,
    # и они применяют fake+split ко всему TLS/QUIC.
    presets = [ "bypass" ];
    defaultPreset = "bypass";

    # Составной пресет: YouTube + сайты, у которых DPI рубит ClientHello по SNI.
    # TCP-стратегия подтверждена blockcheck на rutracker.org, QUIC — для YouTube.
    # Стратегию проверять/подбирать через: doas zapret2-blockcheck --presets
    extraPresets.bypass = {
      description = "Обход для YouTube и заблокированных по SNI";
      hostlist = [
        "youtube.com"
        "youtu.be"
        "i.ytimg.com"
        "googlevideo.com"
        "ytimg.com"
        "ggpht.com"
        "youtubei.googleapis.com"
        "yt3.ggpht.com"
        "jnn-pa.googleapis.com"
        "x.com"
        "twitter.com"
        "rutracker.org"
        "routeway.ai"
        "selora.lol"
        "i.oneme.ru"
        "nyx-cache.chaotic.cx"
        "cache.nixos.org"
      ];
      # hostlistExclude = [ "routeway.ai" "selora.lol" ];
      profiles = [
        {
          filter = {
            tcp = "443";
            l7 = [ "tls" ];
          };
          payload = [ "tls_client_hello" ];
          desync = [
            "fake:blob=fake_default_tls:tcp_md5:tcp_seq=-10000"
            "multidisorder:pos=1,midsld"
          ];
        }
        {
          filter = {
            udp = "443";
            l7 = [ "quic" ];
          };
          payload = [ "quic_initial" ];
          desync = [
            "fake:blob=fake_default_quic:repeats=6"
          ];
        }
      ];
    };

    firewall = {
      # Правило только на WAN: не трогаем VPN-туннели и docker-бриджи.
      interfaces = [ "enp3s0" ];
      # Порты не задаём вручную: модуль выведет их из пресетов
      # (bypass: tcp 443, udp 443).
    };
  };
}
