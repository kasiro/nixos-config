# qBittorrent (демон с веб-мордой)
{ ... }:
{
  services.qbittorrent = {
    enable = true;
    user = "kasiro";
    group = "users";
    openFirewall = true;
    # webuiPort = 8080;
    # torrentPort = 6881;
  };

  # qBittorrent не должен мешать десктопу на HDD
  systemd.services.qbittorrent.serviceConfig = {
    IOSchedulingClass = "idle";
    CPUSchedulingPolicy = "idle";
    Nice = 10;
  };
}
