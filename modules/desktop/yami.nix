# Изолированная сессия «Yami (niri)» в меню GDM (не включает programs.yami)
{ pkgs, yami, ... }:
{
  # Бинарники Yami доступны в системе для запуска из сессии
  environment.systemPackages = [
    yami.packages.${pkgs.stdenv.hostPlatform.system}.yami
  ];

  # Регистрируем .desktop в wayland-sessions рядом с niri/Hyprland/GNOME
  services.displayManager.sessionPackages = [
    (pkgs.callPackage ../../pkgs/yami-session.nix { inherit yami; }).yami-session-desktop
  ];
}
