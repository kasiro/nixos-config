# Опции монтирования корня: меньше записей и реже fsync на HDD
#
# Без lib.mkForce: в modules/hardware/hardware-configuration.nix для "/"
# заданы только device и fsType, атрибут options отсутствует, поэтому
# объявление options здесь не конфликтует (это единственное место, где
# options для "/" задаётся; /boot не трогаем).
{ ... }:
{
  fileSystems."/".options = [ "rw" "noatime" "commit=60" ];

  # swap-файл 10 GiB для гибернации; priority ниже zram (100), чтобы
  # обычный своп шёл в zram, а swapfile был запасом/для гибернации
  swapDevices = [
    {
      device = "/swapfile";
      size = 10240;
      priority = 10;
    }
  ];

  # Кэш Chromium в tmpfs (512M): меньше чтений/записей на HDD
  fileSystems."/home/kasiro/.cache/chromium" = {
    device = "tmpfs";
    fsType = "tmpfs";
    options = [ "size=512M" "mode=0700" "uid=1000" "gid=100" "noatime" ];
  };

  # fstrim раз в месяц вместо weekly (модуль nixpkgs: services.fstrim.interval,
  # он подставляет OnCalendar = [ "" interval ]). Само по себе включено по умолчанию.
  services.fstrim.interval = "monthly";
}
