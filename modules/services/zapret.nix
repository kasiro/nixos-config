{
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
        "--filter-tcp=80,443"
        "--dpi-desync=fake,split2"
        "--dpi-desync-split-pos=1,sniext+1"
        "--dpi-desync-fooling=badseq"
        "--dpi-desync-repeats=6"
        "--dpi-desync-fake-tls=/opt/zapret/files/fake/tls_clienthello_www_google_com.bin"
        "--dpi-desync-fake-tls-mod=rnd,dupsid,sni=www.google.com"
        "--new"
        "--filter-udp=443"
        "--dpi-desync=fake"
        "--dpi-desync-repeats=11"
        "--dpi-desync-fake-quic=/opt/zapret/files/fake/quic_initial_www_google_com.bin"
      ];
    };
  };
}