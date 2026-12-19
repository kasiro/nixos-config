{ ... }:
{
  imports = [
    ./nix-settings.nix
    ./environment.nix
    ./locale.nix
    ./network.nix
    ./packages.nix
    ./zram.nix
    ./udev.nix
    ./filesystem.nix
    ./journald.nix
    ./boot.nix
    ./fish.nix
    ./fontconfig-cache.nix
  ];

  programs.nh.clean = {
    enable = true;
    extraArgs = "--keep 5";
    dates = "daily";
  };
}
