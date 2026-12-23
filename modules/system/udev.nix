# Планировщик I/O и readahead для вращающегося диска
{ ... }:
{
  boot.kernelModules = [ "bfq" ];

  services.udev.extraRules = ''
    # BFQ для HDD (отзывчивость десктопа под смешанной нагрузкой)
    ACTION=="add|change", KERNEL=="sd[a-z]", ATTR{queue/rotational}=="1", ATTR{queue/scheduler}="mq-deadline"

    # AHCI LPM max_performance для настольного HDD
    ACTION=="add|change", SUBSYSTEM=="scsi_host", ATTR{link_power_management_policy}="max_performance"

    # readahead 1024 KB для sda (HDD)
    ACTION=="add|change", KERNEL=="sda", ATTR{queue/read_ahead_kb}="1024"
  '';
}
