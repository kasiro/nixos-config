# Ограничение журнала: меньше записи и fsync на HDD
{ ... }:
{
  services.journald.settings.Journal = {
    SystemMaxUse = "300M";
    Compress = "yes";
    SyncIntervalSec = "30min";
  };
}
