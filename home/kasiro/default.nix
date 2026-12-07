{
  pkgs,
  inputs,
  ...
}:
{
  imports =
    [
      ./desktop/common
      ./desktop/gnome
      ./desktop/hyprland.nix
      ./programs
      ./shell
      ./fish.nix
      ../common

      # Типизированный HM-модуль noctalia (programs.noctalia) из flake проекта
      inputs.noctalia.homeModules.default
    ];

  home.username = "kasiro";

  # Кеши приложений — в tmpfs рантайма пользователя, чтобы не писать на HDD
  # (XDG_RUNTIME_DIR управляется pam_systemd и здесь не трогается)
  xdg.cacheHome = "/run/user/1000/cache";
  
  # Явно включаем генерацию конфигурации курсора (требование Home Manager >= 25.05)
  home.pointerCursor.enable = true;

  # Пакеты только для kasiro (DE-specific в desktop/*/packages.nix)
  home.packages = with pkgs; [
    gpu-screen-recorder
    ffmpeg
    pnpm
    ripgrep
    fd
    jq
  ];
}
