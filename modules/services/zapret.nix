{
  disabledModules = [
    "services/networking/zapret2.nix"
  ];
  # Включаем службу zapret2
  services.zapret2 = {
    enable = true;
    # Выбираем интерфейс, через который работает обход (обычно WAN)
    # interface = "eth0"; 

    # Здесь можно описать доступные профили (пресеты).
    # Проект уже включает готовые пресеты для YouTube, Discord и др.
    # Вы можете использовать их или определить свои.
    profiles.default = {
      # Параметры стратегии обхода. Их подбирают индивидуально под провайдера.
      parameters = [
        # TCP 80
        "--filter-tcp=80"
        "--dpi-desync=fake,multisplit"
        "--dpi-desync-split-seqovl=2"
        "--dpi-desync-split-pos=sld+1"
        "--dpi-desync-fake-http=0x0F"
        "--dpi-desync-autottl=2:2-12"
        "--new"
        # TCP 443
        "--filter-tcp=443"
        "--dpi-desync=multidisorder" # Убрали 'fake,' из начала, как советовали в обсуждении
        "--dpi-desync-split-pos=7,sld+1"
        "--dpi-desync-fake-tls=0x0F0F0F0F"
        "--dpi-desync-fake-tls=/opt/zapret/files/fake/tls_clienthello_www_google_com.bin"
        "--dpi-desync-fake-tls-mod=rnd,dupsid,sni=fonts.google.com"
        "--dpi-desync-fooling=badseq"
        "--dpi-desync-autottl=2:2-12"
        "--new"
        # UDP 443 (QUIC/YouTube)
        "--filter-udp=443"
        "--dpi-desync=fake"
        "--dpi-desync-repeats=11"
        "--dpi-desync-fake-quic=/opt/zapret/files/fake/quic_initial_www_google_com.bin"
        "--new"
        # Discord / STUN
        "--filter-udp=50000-50099"
        "--filter-l7=discord,stun"
        "--dpi-desync=fake"
      ];
    };
  };
}