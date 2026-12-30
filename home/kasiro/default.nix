{
  pkgs,
  inputs,
  ...
}:
{
  imports =
    [
      ./desktop/common
      ./desktop/hyprland.nix
      ./desktop/niri
      ./programs
      ./shell
      ./fish.nix
      ../common

      # Типизированный HM-модуль noctalia (programs.noctalia) из flake проекта
      inputs.noctalia.homeModules.default
    ];

  home.username = "kasiro";

  # Кеши приложений остаются на HDD (~/.cache); перенос в tmpfs не делаем
  # (XDG_RUNTIME_DIR мал по размеру)
  xdg.cacheHome = "/home/kasiro/.cache";
  
  # Пакеты только для kasiro (DE-specific в desktop/*/packages.nix)
  home.packages = with pkgs; [
    gpu-screen-recorder
    obs-studio
    ffmpeg
    pnpm
    ripgrep
    fd
    jq
    lsd
    mission-center
    resources
    rmtrash
    killport
    appimage-run
    luciole
    inputs.rustyfiles.packages.${pkgs.stdenv.hostPlatform.system}.default
  ];
}
