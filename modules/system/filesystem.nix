# Опции монтирования корня: меньше записей и реже fsync на HDD
#
# Без lib.mkForce: в modules/hardware/hardware-configuration.nix для "/"
# заданы только device и fsType, атрибут options отсутствует, поэтому
# объявление options здесь не конфликтует (это единственное место, где
# options для "/" задаётся; /boot не трогаем).
{ ... }:
{
  fileSystems."/".options = [ "rw" "noatime" "commit=60" ];

  # fstrim раз в месяц вместо weekly (модуль nixpkgs: services.fstrim.interval,
  # он подставляет OnCalendar = [ "" interval ]). Само по себе включено по умолчанию.
  services.fstrim.interval = "monthly";
}
