import { mount } from "svelte";

import App from "../backup/App.svelte";

import "../backup/app.css";

export default mount(App, { target: document.getElementById("app")!, props: { mode: "panel" } });
