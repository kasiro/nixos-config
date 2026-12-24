# Загрузчик
{ ... }:
{
  boot.loader.systemd-boot.enable = true;
  boot.loader.efi.canTouchEfiVariables = true;

  # Меньше ждём в меню загрузчика
  boot.loader.timeout = 2;

  # Гибернация: resume с swap-файла /swapfile на разделе с корнем
  # (systemd-initrd понимает persistent-путь /dev/disk/by-uuid/..., а
  # resume_offset= — смещение файла в 4K-страницах, см. filefrag -v)
  boot.resumeDevice = "/dev/disk/by-uuid/91c84198-8d8e-49ee-a725-9689b20ca066";
  boot.kernelParams = [ "resume_offset=90527744" ];
}
