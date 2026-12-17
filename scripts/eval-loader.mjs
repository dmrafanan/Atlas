// Node's TypeScript loader needs explicit extensions for the app's local imports.
import {registerHooks} from "node:module";
registerHooks({resolve(name,context,next){
  if (name.startsWith(".") && !name.endsWith(".ts") && context.parentURL?.endsWith(".ts"))
    return next(name+".ts",context);
  return next(name,context);
}});
