{ lib, ... }:
{
  imports = [
    ./nix-settings.nix
    ./environment.nix
    ./locale.nix
    ./network.nix
    ./packages.nix
    ./zram.nix
    ./udev.nix
    ./smartd.nix
    ./filesystem.nix
    ./journald.nix
    ./boot.nix
    ./fish.nix
    ./fontconfig-cache.nix
    ./rebuild.nix
  ];

  programs.nh.clean = {
    enable = true;
    extraArgs = "--keep 5";
    dates = "daily";
  };

  # nh-clean не должен мешать десктопу на HDD
  systemd.services.nh-clean.serviceConfig = {
    IOSchedulingClass = "idle";
    CPUSchedulingPolicy = "idle";
    Nice = 10;
  };

  # Не запускать пропущенный nh-clean сразу после resume + разброс запуска
  systemd.timers.nh-clean.timerConfig = {
    RandomizedDelaySec = "1h";
    Persistent = lib.mkForce false;
  };
}
