# Ограничение журнала: меньше записи и fsync на HDD
{ ... }:
{
  services.journald.extraConfig = ''
    SystemMaxUse=300M
    Compress=yes
    SyncIntervalSec=30min
  '';
}
