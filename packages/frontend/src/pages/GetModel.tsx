import { Navigate, useParams } from '@solidjs/router';
import type { Component } from 'solid-js';
import { rememberDestination } from '../services/pending-destination.js';

/** What a maker or a model slug may hold in a store id. */
const ID_PART = /^[a-z0-9][a-z0-9._:-]*$/i;

/**
 * `/get/model/<maker>/<slug>`: the address the site's "Get" buttons open. It
 * remembers the model's page, then goes there. Without a session the way goes
 * through sign-in or sign-up first, and the page opens after them.
 */
const GetModel: Component = () => {
  const params = useParams<{ maker: string; slug: string }>();
  const valid = ID_PART.test(params.maker) && ID_PART.test(params.slug);
  const target = valid ? `/models/${params.maker}/${params.slug}` : '/models';
  rememberDestination(target);
  return <Navigate href={target} />;
};

export default GetModel;
