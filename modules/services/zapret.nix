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
    presets = [ "youtube" "sni-drop" ];
    defaultPreset = "youtube";

    # SNI-drop: сайты, у которых DPI рубит ClientHello по SNI.
    # Стратегию проверять/подбирать через: doas zapret2-blockcheck --presets
    extraPresets.sni-drop = {
      description = "SNI-drop: x.com, twitter, rutracker, linkedin";
      hostlist = [
        "x.com"
        "twitter.com"
        "rutracker.org"
        "linkedin.com"
      ];
      profiles = [
        {
          filter = {
            tcp = "443";
            l7 = [ "tls" ];
          };
          payload = [ "tls_client_hello" ];
          desync = [
            "fake:blob=fake_default_tls:tcp_ts=-1000:repeats=2"
            "multisplit:pos=1,midsld"
          ];
        }
      ];
    };

    firewall = {
      # Правило только на WAN: не трогаем VPN-туннели и docker-бриджи.
      interfaces = [ "enp3s0" ];
      # Порты не задаём вручную: модуль выведет их из пресетов
      # (youtube: tcp 443, udp 443; sni-drop: tcp 443).
    };
  };
}
