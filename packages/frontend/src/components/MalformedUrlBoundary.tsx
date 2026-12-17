import { ErrorBoundary, type ParentComponent } from 'solid-js';
import { useLocation } from '@solidjs/router';
import NotFound from '../pages/NotFound.jsx';

function isMalformed(pathname: string): boolean {
  try {
    decodeURI(pathname);
    return false;
  } catch {
    return true;
  }
}

/**
 * The router's root. A path that is not valid percent-encoding
 * (`/tags/pct/50%`) makes every router link throw while it decodes the path
 * (a URIError, then errors from the links' broken state), which left the app
 * blank. On such a path this boundary shows the 404 page instead, with a
 * plain link home since router links cannot render there. Any error on a
 * well-formed path is not ours to handle and goes on up.
 */
const MalformedUrlBoundary: ParentComponent = (props) => {
  const location = useLocation();
  return (
    <ErrorBoundary
      fallback={(error: unknown) => {
        if (!(error instanceof URIError) && !isMalformed(location.pathname)) throw error;
        return <NotFound plainLink />;
      }}
    >
      {props.children}
    </ErrorBoundary>
  );
};

export default MalformedUrlBoundary;
