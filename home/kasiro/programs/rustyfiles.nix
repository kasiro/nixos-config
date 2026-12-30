{
  pkgs,
  inputs,
  ...
}:
{
  # Пакеты только для kasiro (DE-specific в desktop/*/packages.nix)
  home.packages = with pkgs; [
    inputs.rustyfiles.packages.${pkgs.stdenv.hostPlatform.system}.default
  ];
}
