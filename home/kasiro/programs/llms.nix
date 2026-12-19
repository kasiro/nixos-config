{ inputs, pkgs, ... }:
{
  home.packages = [
    inputs.llm-agents.packages.${pkgs.stdenv.hostPlatform.system}.minimax-code
    # inputs.llm-agents.packages.${pkgs.stdenv.hostPlatform.system}.zcode
  ];
}
