# Планировщик I/O и readahead для вращающегося диска
{ ... }:
{
  services.udev.extraRules = ''
    # mq-deadline для HDD (отзывчивость/предсказуемость на вращающемся диске)
    ACTION=="add|change", KERNEL=="sd[a-z]", ATTR{queue/rotational}=="1", ATTR{queue/scheduler}="mq-deadline"

    # AHCI LPM max_performance для настольного HDD
    ACTION=="add|change", SUBSYSTEM=="scsi_host", ATTR{link_power_management_policy}="max_performance"

    # readahead 8192 KB для sda (HDD; минимум ядра при max_sectors_kb=4096)
    ACTION=="add|change", KERNEL=="sda", ATTR{queue/read_ahead_kb}="8192"
  '';
}
