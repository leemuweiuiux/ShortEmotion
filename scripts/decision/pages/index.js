// A股投资决策看板各页（key 与 /api/decision?page= 一致）。
import overview from "./overview.js";
import temperature from "./temperature.js";
import funds from "./funds.js";
import rotation from "./rotation.js";
import options from "./options.js";
import risk from "./risk.js";

export const PAGES = {
  overview: { render: overview },
  temperature: { render: temperature },
  funds: { render: funds },
  rotation: { render: rotation },
  options: { render: options },
  risk: { render: risk }
};
