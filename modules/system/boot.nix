# Загрузчик
{ ... }:
{
  boot.loader.systemd-boot.enable = true;
  boot.loader.efi.canTouchEfiVariables = true;

  # Меньше ждём в меню загрузчика
  boot.loader.timeout = 2;
}
