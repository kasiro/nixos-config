{
  pkgs,
  inputs,
  ...
}:
{
  imports = [
    ./desktop
    ./programs
    ./services
    ../common

    # Типизированный HM-модуль noctalia (programs.noctalia) из flake проекта
    inputs.noctalia.homeModules.default
  ];

  home.username = "whitepeach";

  home.packages = with pkgs; [
    home-manager
    appimage-run
    ayugram-desktop
  ];
}
