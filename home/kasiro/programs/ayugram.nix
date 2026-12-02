{ pkgs, inputs, ... }:
{
  home.packages = [ # или environment.systemPackages
    inputs.ayugram-desktop.packages.${pkgs.stdenv.hostPlatform.system}.ayugram-desktop
  ];
}
