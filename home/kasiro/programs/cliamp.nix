{ inputs, pkgs, ... }:
{
  home.packages = with pkgs; [
    inputs.cliamp.packages.${pkgs.stdenv.hostPlatform.system}.default
    yt-dlp
  ];
}
